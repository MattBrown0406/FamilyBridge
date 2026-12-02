import { Ionicons } from '@expo/vector-icons';
import { useAiConsent } from '@/components/AiConsent';
import { FreeLeft, PlusUpsell, usePlus } from '@/components/PlusUpsell';
import { useFreeAi } from '@/lib/freeAi';
import { orgName } from '@/lib/orgName';
import { isLinkLive } from '@/store/careMap';
import { router, useFocusEffect, useLocalSearchParams, useNavigation } from 'expo-router';
import { crisisShown, setCrisisShown } from '@/lib/crisisOpen';
import { useEffect, useRef, useState } from 'react';
import { useHeaderHeight } from 'expo-router/react-navigation';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, Image, KeyboardAvoidingView, Platform, Pressable, ScrollView, type ScrollViewInstance, StyleSheet, Text, TextInput, View } from 'react-native';
import { ConfirmButton } from '@/components/ConfirmButton';
import { CrisisNotice } from '@/components/safety/CrisisNotice';
import { patternsForCoach } from '@/components/insights/FamilyPatternsCard';
import { CoachNextTools } from '@/components/today/CoachNextTools';
import { flagCrisis } from '@/lib/coachRoutes';
import { ownParams } from '@/lib/linkAddress';
import { takeAutoSend, takeCarried, TALK_QUESTION_MAX } from '@/lib/talk';
import { Body, Button, Card, H2, Label, Pill, Row, Small } from '@/components/ui';
import * as ImagePicker from 'expo-image-picker';
import { pickWebImages, WEB_IMAGE_TYPES, webBase64 } from '@/lib/webImagePick';
import { askCoach, coachConfigured, CoachError, coachFailureText, looksLikeCrisis, MAX_SHOT_BYTES, type CoachImage } from '@/lib/coach';
import { useCrisisCheck } from '@/lib/crisisCheck';
import { clip } from '@/lib/limits';
import { daysInRecovery } from '@/lib/recoveryDays';
import { forFamily } from '@/lib/familyGuard';
import { uid } from '@/lib/id';
import { typedRelation } from '@/lib/labels';
import { familyMembers, recoveryMember } from '@/lib/scores';
import { useFamily } from '@/store/FamilyStore';
import { colors, radius, space } from '@/theme';
import type { CoachMessage, Member } from '@/types';

const TOPICS: { id: string; icon: React.ComponentProps<typeof Ionicons>['name'] }[] = [
  { id: 'communication', icon: 'chatbubble-ellipses' },
  { id: 'boundaries', icon: 'shield-checkmark' },
  { id: 'enabling', icon: 'swap-horizontal' },
  { id: 'treatment', icon: 'medkit' },
  { id: 'insurance', icon: 'document-text' },
  { id: 'mentalHealth', icon: 'happy' },
  { id: 'relapse', icon: 'refresh' },
  { id: 'mat', icon: 'medical' },
  { id: 'selfCare', icon: 'heart' },
  { id: 'kids', icon: 'people' },
];

export default function Coach() {
  const ai = useAiConsent();
  // Measured, so the composer clears the keyboard on every iPhone (incl. Dynamic Island).
  const headerHeight = useHeaderHeight();
  const { t } = useTranslation('coach');
  const { state, me, mode, update } = useFamily();
  const params = useLocalSearchParams<{ reword?: string; ask?: string; send?: string }>();
  // Takes a used token out of this screen's own address. Through this screen's navigation, not router.setParams: that
  // goes to whichever route is in front, and when the Coach is opened from a tool's screen (Plan a talk, Right now) its
  // tab is not yet in front as this runs, so the token stayed in the address bar.
  const navigation = useNavigation();
  const clearParams = (names: ('reword' | 'ask' | 'send')[]) => ownParams(navigation)(Object.fromEntries(names.map((n) => [n, undefined])));
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [shots, setShots] = useState<(CoachImage & { uri: string })[]>([]);

  // Screenshots of texts or emails (up to 3) sent with the next question.
  const [shotErr, setShotErr] = useState('');
  const pickShots = async () => {
    setShotErr('');
    // On the web, through the file picker (the image picker never settles on a non-image), each with its real type;
    // a file the Coach can't read is refused with a message instead of nothing happening.
    if (Platform.OS === 'web') {
      try {
        const files = await pickWebImages(WEB_IMAGE_TYPES, true);
        // Too big for the AI: refused here with the screen's "too long" words, before anything is read or sent.
        if (files.some((f) => (f.size ?? 0) > MAX_SHOT_BYTES)) return setShotErr(t('common:errors.docTooLong'));
        const picked = await Promise.all(files.map(async (f) => ({ uri: f.uri, data: await webBase64(f.uri), media_type: f.mimeType as CoachImage['media_type'] })));
        setShots((prev) => [...prev, ...picked].slice(0, 3));
      } catch (e) {
        // Not a photo: the image-only words; a photo that couldn't be read: the "couldn't be read" words.
        setShotErr(t(e instanceof Error && e.message === 'unsupported' ? 'common:errors.imageOnly' : 'common:errors.docUnreadable'));
      }
      return;
    }
    const r = await ImagePicker.launchImageLibraryAsync({ mediaTypes: ['images'], allowsMultipleSelection: true, selectionLimit: 3, quality: 0.6, base64: true, preferredAssetRepresentationMode: ImagePicker.UIImagePickerPreferredAssetRepresentationMode.Compatible }).catch(() => null);
    if (!r || r.canceled) return;
    const picked = r.assets
      .filter((a) => a.base64)
      .map((a) => ({ uri: a.uri, data: a.base64 as string, media_type: (a.mimeType === 'image/png' ? 'image/png' : 'image/jpeg') as CoachImage['media_type'] }));
    setShots((prev) => [...prev, ...picked].slice(0, 3));
  };
  const [crisis, setCrisis] = useState(false);
  // The AI crisis check behind the word check (7.0): it only ever adds the crisis card.
  const aiCrisis = useCrisisCheck();
  // Whether this screen is in front: an AI verdict that comes in after the person left opens crisis help itself.
  const focused = useRef(false);
  const onFocus = useRef(() => {
    focused.current = true;
    return () => {
      focused.current = false;
    };
  }).current;
  useFocusEffect(onFocus);
  // Questions the AI check called an emergency (before they're in the conversation, they're marked as they go in).
  const aiFlagged = useRef(new Set<string>());
  const scroll = useRef<ScrollViewInstance>(null);
  const sending = useRef(false);
  // Where the conversation is scrolled (offset, visible height, content height): a reply doesn't pull someone down who
  // scrolled up to read while the Coach was thinking.
  const view = useRef({ y: 0, h: 0, content: 0 });
  const awayFromEnd = () => view.current.h > 0 && view.current.y + view.current.h < view.current.content - 120;
  // Earlier conversation: shown from its end once, when it is first laid out.
  const startedAtEnd = useRef(false);
  // The reply to bring into view (its top, so a long answer is read from its start), once it is laid out.
  const reveal = useRef<string | null>(null);
  // What the composer and the family hold now (a failed question goes back only into an empty composer, in the same family).
  const composer = useRef({ text, shots });
  composer.current = { text, shots };
  const familyNow = useRef(state.familyId);
  familyNow.current = state.familyId;
  const plus = usePlus();
  // Free families: a few questions a day, then the upgrade card.
  const free = useFreeAi('coach', plus);
  const r = recoveryMember(state);

  useEffect(() => {
    if (params.reword) {
      // The message to reword comes from memory under the one-time token the chat made (never from the link: on the
      // web the words would sit in the address bar and the browser's history).
      const words = takeCarried(params.reword);
      clearParams(['reword']);
      if (words) setText(t('rewordPrompt', { text: words }));
    }
  }, [params.reword]);
  // A question started from another screen (e.g. "What's happening right now?"), ready to send or edit.
  // "Plan a talk", "How did it go?" and "Check my reply" send theirs straight away: the person already wrote it on that
  // screen. The question comes from memory under the one-time token those screens make (never from the link).
  useEffect(() => {
    if (params.send) {
      const q = takeAutoSend(params.send);
      clearParams(['send', 'ask']);
      if (!q) return;
      // Still answering an earlier question: this one waits in the composer instead of being dropped.
      if (!busy && !sending.current) void send(clip(q, TALK_QUESTION_MAX), 'screen');
      else if (!composer.current.text.trim()) setText(clip(q, TALK_QUESTION_MAX));
    } else if (params.ask) {
      // A question to look at before sending ("What's happening right now?", the first step): also under a one-time
      // token, never the words themselves. They name the loved one and what is happening ("Jordan is using again"),
      // and in the link they sat in the address bar and the browser's history (December 2).
      const q = takeCarried(params.ask);
      clearParams(['ask']);
      if (q) setText(clip(q, 1500));
    }
  }, [params.ask, params.send]);

  // The latest answer and the question it answers: the tools it points to show under it (7.0, the Coach as the front door).
  const lastAnswer = state.coach[state.coach.length - 1]?.from === 'coach' ? state.coach[state.coach.length - 1] : undefined;
  const lastQuestion = lastAnswer ? [...state.coach].reverse().find((m) => m.from === 'me') : undefined;

  const days = daysInRecovery(state);
  // No relation typed: the role says it (this context is in English).
  const relationOf = (m: Member) => typedRelation(m) || (m.role === 'recovery' ? 'a family member' : `a ${m.role}`);
  const context = [
    `I am ${relationOf(me).toLowerCase()} (${me.role}).`,
    // No day count when no recovery start day is saved (for example while the loved one is still using).
    r && r.id !== me.id ? (days === null ? `My family member with a substance use problem is ${relationOf(r).toLowerCase()}, not in recovery yet.` : `My family member in recovery is ${relationOf(r).toLowerCase()}, ${days} days into recovery.`) : null,
    r && r.id === me.id ? (days === null ? `I am the one with the substance use problem, not in recovery yet.` : `I am the one in recovery, ${days} days in.`) : null,
    // Removed members aren't named to the AI.
    `Our family: ${familyMembers(state).map(relationOf).join(', ')}.`,
    // Keep the Coach consistent with the latest Family Insights (helpers only; never shown to the person in recovery).
    state.insightsEnabled && me.role !== 'recovery' && state.insights?.[0]
      ? (() => {
          const d = state.insights![0].data;
          const mine = d.coaching.find((c) => c.memberId === me.id);
          return `Latest Family Insights: ${d.headline} ${mine ? `Coaching for me: ${mine.working} Suggested next line: "${mine.nextLine}"` : ''}`;
        })()
      : null,
    // Stay consistent with what the family agreed on (their pact), so the Coach never advises against it.
    `Where we are: ${state.stage === 'recovery' ? 'early recovery' : state.stage === 'treatment' ? 'in treatment' : 'still using, not in treatment'}.`,
    state.pacts[0]
      ? (() => {
          const b = state.pacts[0].body;
          const answers = Object.entries(b.answers).map(([k, v]) => `${k}: ${v}`).join('; ');
          return clip(`Our family pact — goal: ${b.goal}${b.wont.length ? ` We won't: ${b.wont.join('; ')}.` : ''}${answers ? ` Our answers: ${answers}.` : ''}`, 600);
        })()
      : null,
    // Patterns across the family (asked around a "no", shared signs, help brought up, calmer kinds of talk): helpers only,
    // and only when the family turned Family Insights on (that switch is what lets the family's records go to the AI).
    // Last and capped, so the pact before it is never what the server's length cut drops.
    me.role !== 'recovery' && state.insightsEnabled ? clip(patternsForCoach(state) ?? '', 300) || null : null,
  ]
    .filter(Boolean)
    .join(' ');

  // Into the family the question was asked in: a late answer after a move to another family is dropped.
  const push = (m: Omit<CoachMessage, 'id' | 'at'>, fid = state.familyId) => {
    const msg = { ...m, id: uid(), at: new Date().toISOString() };
    update(forFamily(fid, (s) => ({ ...s, coach: [...s.coach, msg] })));
    return msg;
  };

  // 'screen': a question written on Plan a talk / How did it go? / Check my reply. It goes alone (none of the composer's
  // screenshots) and leaves whatever the person had typed or attached in the composer as it was.
  const send = async (q = text, from: 'composer' | 'screen' = 'composer') => {
    const attached = from === 'screen' ? [] : shots;
    const body = q.trim() || (attached.length ? t('live:shots.defaultQuestion') : '');
    if (!body || busy || sending.current) return;
    // Guard against a double tap while the allowance read, consent sheet or network call is pending.
    sending.current = true;
    // Crisis help shows right away, before anything else; words the check doesn't know go to the AI check behind it.
    const words = looksLikeCrisis(body);
    if (words) setCrisis(true);
    const fid = state.familyId;
    const aiVerdict = words ? Promise.resolve(false) : Promise.resolve(aiCrisis(body, () => onAiCrisis(body, fid))).then(Boolean, () => false);
    try {
      // Allowance not read yet (a quick first question): read it before the consent sheet or the network call.
      const usedUp = await free.checkUsedUp();
      if (usedUp) {
        // Safety first: crisis help is never behind the upgrade. The word check's card is already showing; otherwise the
        // AI check's verdict is awaited first (it has its own 10-second limit), and only no emergency goes on to the upgrade.
        if (!words) {
          setBusy(true);
          const crisisFound = await aiVerdict;
          setBusy(false);
          // Only while the Coach is still in front and in the same family: never over crisis help or another screen.
          if (!crisisFound && focused.current && familyNow.current === fid) router.push({ pathname: '/tools/subscription', params: { from: 'limit' } });
        }
        // A question sent from another screen isn't lost: it waits in the composer.
        if (!composer.current.text.trim()) setText(q);
        return;
      }
      if (mode === 'synced' && !(await ai.request())) {
        if (!composer.current.text.trim()) setText(q);
        return;
      }
      await ask(body, attached, q, from === 'composer');
    } finally {
      sending.current = false;
    }
  };

  // The AI check said emergency: the crisis card, the question marked (Today's safety step and the buttons under the
  // answer read it), and crisis help opened if this screen isn't in front any more.
  const onAiCrisis = (body: string, fid = state.familyId) => {
    setCrisis(true);
    aiFlagged.current.add(body);
    update(forFamily(fid, (s) => ({ ...s, coach: flagCrisis(s.coach, body) })));
    if (!focused.current && !crisisShown()) {
      setCrisisShown(true);
      router.push('/tools/crisis');
    }
  };

  const ask = async (body: string, attached: typeof shots, typed = body, fromComposer = true) => {
    if (fromComposer) {
      setText('');
      setShots([]);
      composer.current = { text: '', shots: [] };
    }
    if (looksLikeCrisis(body)) setCrisis(true);
    const fid = state.familyId;
    // Only a note about the screenshots is kept in history; the images themselves aren't stored.
    const mine = push({ from: 'me', text: attached.length ? `📎 ${t('live:shots.attached', { count: attached.length })}\n${body}` : body, ...(aiFlagged.current.has(body) ? { crisis: true } : {}) });
    setTimeout(() => scroll.current?.scrollToEnd({ animated: true }), 50);
    if (!coachConfigured || mode !== 'synced') {
      push({ from: 'coach', text: mode === 'demo' ? t(process.env.EXPO_PUBLIC_DEMO_SITE === '1' ? 'demoUnavailableSite' : 'demoUnavailable') : t('notConnected') }, fid);
      return;
    }
    setBusy(true);
    // The reply is brought into view unless the person scrolled up to read meanwhile.
    const answer = (m: Omit<CoachMessage, 'id' | 'at'>) => {
      const follow = !awayFromEnd();
      const msg = push(m, fid);
      reveal.current = follow ? msg.id : null;
    };
    try {
      const reply = await askCoach([...state.coach, mine], context, attached.map(({ media_type, data }) => ({ media_type, data })), fid);
      answer({ from: 'coach', text: reply });
    } catch (e) {
      if (e instanceof CoachError && e.code === 'plus_required') {
        // The server's sentence explains it; the upgrade card appears above.
        free.markUsedUp(e.reason);
        answer({ from: 'coach', text: e.reason === 'free_limit' ? e.message : t('common:errors.plusRequired') });
      } else {
        answer({ from: 'coach', text: coachFailureText(e) });
        // No answer at all (offline, timed out): the question and its screenshots go back into the composer, if it is
        // still empty and the same family is open, so it can be sent again without retyping.
        const noAnswer = !(e instanceof CoachError) || e.status === 0;
        if (noAnswer && familyNow.current === fid && !composer.current.text.trim() && !composer.current.shots.length) {
          setText(typed);
          setShots(attached);
        }
      }
    } finally {
      if (!plus) void free.refresh();
      setBusy(false);
    }
  };

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: colors.bg }} behavior={Platform.OS === 'ios' ? 'padding' : undefined} keyboardVerticalOffset={headerHeight}>
      <ScrollView
        ref={scroll}
        contentContainerStyle={styles.content}
        keyboardShouldPersistTaps="handled"
        scrollEventThrottle={64}
        onLayout={(e) => { view.current.h = e.nativeEvent.layout.height; }}
        onScroll={(e) => { view.current.y = e.nativeEvent.contentOffset.y; view.current.h = e.nativeEvent.layoutMeasurement.height; }}
        onContentSizeChange={(_w, h) => {
          view.current.content = h;
          if (!startedAtEnd.current && state.coach.length > 0) {
            startedAtEnd.current = true;
            scroll.current?.scrollToEnd({ animated: false });
          }
        }}
      >
        {(state.care?.links ?? []).some((l) => isLinkLive(l) && l.guidance) ? (
          <Pill
            icon="briefcase"
            color={colors.plum}
            text={t('careTeam:coachFollows', { name: orgName(state.care?.orgs.find((o) => o.id === state.care?.links.find((l) => isLinkLive(l) && l.guidance)?.orgId)) })}
          />
        ) : null}
        <View style={styles.modes}>
          <Pressable accessibilityRole="button" onPress={() => router.push('/tools/live-coach')} style={({ pressed }) => [styles.mode, { opacity: pressed ? 0.8 : 1 }]}>
            <Ionicons name="ear" size={22} color={colors.plum} />
            <Text style={styles.modeTitle}>{t('live:entry.liveTitle')}</Text>
            <Text style={styles.modeSub}>{t('live:entry.liveSub')}</Text>
          </Pressable>
          <Pressable accessibilityRole="button" onPress={pickShots} style={({ pressed }) => [styles.mode, { opacity: pressed ? 0.8 : 1 }]}>
            <Ionicons name="images" size={22} color={colors.bridge} />
            <Text style={styles.modeTitle}>{t('live:entry.shotTitle')}</Text>
            <Text style={styles.modeSub}>{t('live:entry.shotSub')}</Text>
          </Pressable>
          {me.role !== 'recovery' ? (
            <Pressable accessibilityRole="button" onPress={() => router.push('/tools/rehearse')} style={({ pressed }) => [styles.mode, { opacity: pressed ? 0.8 : 1 }]}>
              <Ionicons name="chatbubbles" size={22} color={colors.sunrise} />
              <Text style={styles.modeTitle}>{t('live:entry.practiceTitle')}</Text>
              <Text style={styles.modeSub}>{t('live:entry.practiceSub')}</Text>
            </Pressable>
          ) : null}
        </View>
        {me.role !== 'recovery' ? (
          <Row style={{ gap: 8, flexWrap: 'wrap' }}>
            <Button small kind="secondary" icon="map" title={t('talk:entryPlanTitle')} onPress={() => router.push('/tools/talk-plan')} />
            <Button small kind="secondary" icon="chatbubble-ellipses" title={t('talk:entryDebriefTitle')} onPress={() => router.push('/tools/talk-debrief')} />
            <Button small kind="secondary" icon="checkmark-done" title={t('talk:entryReplyTitle')} onPress={() => router.push('/tools/reply-check')} />
          </Row>
        ) : null}
        {!plus && free.usedUp ? <PlusUpsell feature="coach" usedUp={free.hadFree} /> : null}
        {!plus && mode === 'synced' ? <FreeLeft kind="coach" left={free.left} /> : null}
        {state.coach.length === 0 ? (
          <View style={{ gap: space(4) }}>
            <View style={{ alignItems: 'center', gap: space(2), paddingVertical: space(4) }}>
              <View style={[styles.orb, { backgroundColor: colors.bridge }]}>
                <Ionicons name="sparkles" size={28} color="#fff" />
              </View>
              <H2 style={{ fontSize: 20 }}>{t('empty.title')}</H2>
              <Small style={{ textAlign: 'center', maxWidth: 440 }}>
                {t('empty.subtitle')}
              </Small>
            </View>
            <Label>{t('empty.startWithTopic')}</Label>
            <View style={styles.topics}>
              {TOPICS.map((topic) => (
                <Pressable key={topic.id} accessibilityRole="button" onPress={() => send(t(`topics.${topic.id}.q`))} style={({ pressed }) => [styles.topic, { opacity: pressed ? 0.7 : 1 }]}>
                  <Ionicons name={topic.icon} size={18} color={colors.bridge} />
                  <Text style={styles.topicText}>{t(`topics.${topic.id}.label`)}</Text>
                </Pressable>
              ))}
            </View>
          </View>
        ) : (
          state.coach.map((m) => (
            <View
              key={m.id}
              onLayout={reveal.current === m.id ? (e) => { reveal.current = null; scroll.current?.scrollTo({ y: Math.max(0, e.nativeEvent.layout.y - space(3)), animated: true }); } : undefined}
              style={[styles.bubble, m.from === 'me' ? [styles.me, { backgroundColor: colors.bridge }] : styles.bot]}
            >
              {m.from === 'coach' ? (
                <Row style={{ gap: 6, marginBottom: 4 }}>
                  <Ionicons name="sparkles" size={13} color={colors.bridge} />
                  <Text style={{ fontSize: 12, fontWeight: '800', color: colors.bridge }}>{t('coachName')}</Text>
                </Row>
              ) : null}
              <Text style={{ color: m.from === 'me' ? '#fff' : colors.ink, fontSize: 15, lineHeight: 22 }}>{m.text}</Text>
            </View>
          ))
        )}
        {lastAnswer && lastQuestion && !busy ? <CoachNextTools question={lastQuestion.text} crisis={!!lastQuestion.crisis} answer={lastAnswer.text} role={me.role} stage={state.stage} /> : null}
        {busy ? (
          <Row style={{ paddingLeft: space(2) }}>
            <ActivityIndicator color={colors.bridge} />
            <Small>{t('thinking')}</Small>
          </Row>
        ) : null}
        {state.coach.length > 0 ? (
          <ConfirmButton icon="refresh" title={t('newConversation')} message={t('newConversationConfirm')} onConfirm={() => { update((s) => ({ ...s, coach: [] })); setCrisis(false); }} />
        ) : null}
        <Small style={{ textAlign: 'center', fontSize: 11 }}>
          {t('disclaimer')}
        </Small>
      </ScrollView>
      {crisis ? <CrisisNotice onDismiss={() => setCrisis(false)} /> : null}
      {shotErr ? <Small style={{ color: colors.coralDeep, paddingHorizontal: space(3), paddingTop: space(2) }}>{shotErr}</Small> : null}
      {shots.length ? (
        <View style={styles.shotsRow}>
          {shots.map((sh, i) => (
            <View key={sh.uri}>
              <Image source={{ uri: sh.uri }} style={styles.shot} />
              <Pressable accessibilityRole="button" accessibilityLabel={t('common:actions.remove')} onPress={() => setShots((prev) => prev.filter((_, j) => j !== i))} style={styles.shotX}>
                <Ionicons name="close" size={14} color="#fff" />
              </Pressable>
            </View>
          ))}
          <Small style={{ flex: 1 }}>{t('live:shots.hint')}</Small>
        </View>
      ) : null}
      <View style={styles.composer}>
        <Pressable accessibilityRole="button" accessibilityLabel={t('live:shots.attach')} onPress={pickShots} disabled={busy} style={[styles.attachBtn, { backgroundColor: colors.bridgeSoft }]}>
          <Ionicons name="image-outline" size={22} color={colors.bridge} />
        </Pressable>
        <TextInput value={text} onChangeText={setText} placeholder={shots.length ? t('live:shots.placeholder') : t('placeholder')} placeholderTextColor="#9AA5B1" style={styles.input} multiline />
        <Pressable accessibilityRole="button" accessibilityLabel={t('ask')} onPress={() => send()} disabled={(!text.trim() && !shots.length) || busy} style={[styles.sendBtn, { backgroundColor: colors.bridge }, ((!text.trim() && !shots.length) || busy) && { opacity: 0.4 }]}>
          <Ionicons name="arrow-up" size={20} color="#fff" />
        </Pressable>
      </View>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  // Three across where they fit; on a narrow phone (iPhone SE) the third goes below, so no word is cut in the middle.
  modes: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  mode: { flexGrow: 1, flexShrink: 1, flexBasis: 104, backgroundColor: colors.card, borderRadius: radius.md, borderWidth: 1, borderColor: colors.line, padding: space(3.5), gap: 4 },
  modeTitle: { fontWeight: '800', color: colors.ink, fontSize: 14 },
  modeSub: { color: colors.muted, fontSize: 12, lineHeight: 16 },
  shotsRow: { flexDirection: 'row', alignItems: 'center', gap: 8, paddingHorizontal: space(3), paddingTop: space(2), backgroundColor: colors.card, borderTopWidth: 1, borderTopColor: colors.line },
  shot: { width: 52, height: 52, borderRadius: 8, backgroundColor: colors.line },
  shotX: { position: 'absolute', top: -6, right: -6, width: 20, height: 20, borderRadius: 10, backgroundColor: colors.ink, alignItems: 'center', justifyContent: 'center' },
  attachBtn: { width: 40, height: 40, borderRadius: 20, backgroundColor: colors.bridgeSoft, alignItems: 'center', justifyContent: 'center' },
  content: { padding: space(4), gap: space(3), width: '100%', maxWidth: 760, alignSelf: 'center', paddingBottom: space(8) },
  orb: { width: 64, height: 64, borderRadius: 32, backgroundColor: colors.bridge, alignItems: 'center', justifyContent: 'center' },
  topics: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  topic: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: colors.card, borderWidth: 1, borderColor: colors.line, paddingHorizontal: 14, paddingVertical: 11, borderRadius: radius.md, flexGrow: 1, flexBasis: '45%' },
  topicText: { fontWeight: '700', color: colors.ink, fontSize: 14 },
  bubble: { padding: space(3.5), borderRadius: radius.md, maxWidth: '90%' },
  me: { alignSelf: 'flex-end', backgroundColor: colors.bridge, borderBottomRightRadius: 4 },
  bot: { alignSelf: 'flex-start', backgroundColor: colors.card, borderWidth: 1, borderColor: colors.line, borderBottomLeftRadius: 4 },
  composer: { flexDirection: 'row', alignItems: 'flex-end', gap: 8, padding: space(3), borderTopWidth: 1, borderTopColor: colors.line, backgroundColor: colors.card },
  input: { flex: 1, minHeight: 40, maxHeight: 120, backgroundColor: colors.bg, borderRadius: 20, paddingHorizontal: 14, paddingTop: 10, paddingBottom: 10, fontSize: 15, color: colors.ink },
  sendBtn: { width: 40, height: 40, borderRadius: 20, backgroundColor: colors.bridge, alignItems: 'center', justifyContent: 'center' },
});
