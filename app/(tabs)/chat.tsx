import { Ionicons } from '@expo/vector-icons';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { useHeaderHeight } from 'expo-router/react-navigation';
import { useTranslation } from 'react-i18next';
import { FlatList, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { Avatar, Body, Button, Chips, Field, Row, Sheet, Small } from '@/components/ui';
import { ChatReleasePrompt } from '@/components/care/ChatRelease';
import { licensedPractices, releaseStatus } from '@/lib/chatRelease';
import { withNewRow } from '@/lib/newRow';
import { dayKey, fmtDay, fmtTime } from '@/lib/dates';
import { CrisisNotice } from '@/components/safety/CrisisNotice';
import { useEasyView } from '@/components/EasyView';
import { looksLikeCrisis } from '@/lib/coach';
import { useCrisisCheck } from '@/lib/crisisCheck';
import { friendlyError } from '@/lib/errors';
import { forFamily } from '@/lib/familyGuard';
import { uid } from '@/lib/id';
import { LIMITS, limitTyped, overLimit } from '@/lib/limits';
import { moderate, type ModerationResult } from '@/lib/moderation';
import { pauseNoticeText } from '@/lib/pauseNotice';
import { restoreDraft } from '@/lib/refusedDraft';
import { carryText } from '@/lib/talk';
import { useFamily } from '@/store/FamilyStore';
import { colors, radius, space, textColor } from '@/theme';
import type { ChatMessage } from '@/types';
import { isFormerMember, isFormerStaff, isLinkLive } from '@/store/careMap';

const PAUSE_WINDOWS = ['1h', 'tonight', '24h'] as const;

/** How many of the latest messages open at once; the rest come a page at a time. */
const CHAT_PAGE = 60;

export default function Chat() {
  // Measured, so the composer clears the keyboard on every iPhone (incl. Dynamic Island).
  const headerHeight = useHeaderHeight();
  const { t } = useTranslation('chat');
  const { state, me, member, update, save } = useFamily();
  // Easy view: bigger messages and a bigger box to type in.
  const { scale: z } = useEasyView();
  const [text, setText] = useState('');
  const [check, setCheck] = useState<ModerationResult | null>(null);
  const [tooLong, setTooLong] = useState(false);
  const [pauseOpen, setPauseOpen] = useState(false);
  const [pauseTopic, setPauseTopic] = useState('');
  const [pauseFor, setPauseFor] = useState<(typeof PAUSE_WINDOWS)[number]>('24h');
  const [pauseCheck, setPauseCheck] = useState<ModerationResult | null>(null);
  // The server refused the pause (a name changed on another device, a lost connection): the sheet stays open to retry.
  const [pauseFailed, setPauseFailed] = useState<string | null>(null);
  // The topic as it was when the sheet last asked about it: tapping again sends that, as Send anyway does in the composer.
  const pauseAsked = useRef<string | null>(null);
  const [pauseAudience, setPauseAudience] = useState(false);
  const [pauseBusy, setPauseBusy] = useState(false);
  const [showing, setShowing] = useState(CHAT_PAGE);
  const list = useRef<FlatList<ChatMessage>>(null);
  const retry = useRef<{ text: string; id: string } | null>(null);
  const pauseRetry = useRef<{ text: string; id: string } | null>(null);
  const [crisis, setCrisis] = useState(false);
  // The AI crisis check behind the word check (7.0): it only ever adds the crisis card, later, never holds a message.
  const aiCrisis = useCrisisCheck();
  const [crisisHeld, setCrisisHeld] = useState(false);
  // Today's "Ask for a pause" opens the sheet, not just the chat.
  const { pause } = useLocalSearchParams<{ pause?: string }>();
  useEffect(() => {
    if (!pause) return;
    setPauseCheck(null);
    setPauseFailed(null);
    setPauseOpen(true);
    router.setParams({ pause: undefined });
  }, [pause]);
  const messages = [...state.chat].sort((a, b) => a.at.localeCompare(b.at));
  const shown = messages.slice(-showing);
  const newestFirst = [...shown].reverse();
  const care = state.care;
  // Practices the family shares its chat with can read and post here — everyone should know.
  // A practice that pays for the family reads by each person's release (said by name below), not by the switch.
  const licensed = licensedPractices(state);
  const watchers = (care?.links ?? [])
    .filter((l) => isLinkLive(l) && l.scopes.chat && !licensed.some((p) => p.orgId === l.orgId))
    .map((l) => care?.orgs.find((o) => o.id === l.orgId))
    .filter(Boolean)
    .map((o) => o!.brandName || o!.name);
  const staffLabel = (m: ChatMessage) => {
    const st = care?.staff.find((s) => s.id === m.senderStaffId);
    const org = care?.orgs.find((o) => o.id === (m.orgId ?? st?.orgId));
    // A team member removed since: named as such, beside their practice if it is still there.
    const name = isFormerStaff(m.senderStaffId) ? t('common:formerStaff') : st?.name;
    return [name, org?.brandName || org?.name].filter(Boolean).join(' · ') || t('professional');
  };
  // A family member deleted since (their old posts kept, with no member): named neutrally.
  const memberName = (id: string) => member(id)?.name ?? (isFormerMember(id) ? t('common:formerMember') : '');
  const quoteOf = (id?: string) => {
    const q = id ? state.chat.find((m) => m.id === id) : undefined;
    if (!q) return null;
    const who = q.senderStaffId ? staffLabel(q) : memberName(q.memberId);
    return (
      <View style={styles.quote}>
        <Small numberOfLines={2} style={{ color: colors.ink }}>
          <Text style={{ fontWeight: '700' }}>{who}: </Text>
          {q.text}
        </Small>
      </View>
    );
  };

  const send = (force = false, crisisOk = false) => {
    const body = text.trim();
    if (!body) return;
    // The database takes up to 4000 characters: keep what was typed and say so, rather than lose it to a refused save.
    if (overLimit(body, LIMITS.message)) return setTooLong(true);
    // The family isn't an emergency line: this comes up whatever happens to the message.
    if (looksLikeCrisis(body)) {
      setCrisis(true);
      // A helper is told before it posts that the person it may be about can read this chat. They can still send it.
      if (me.role !== 'recovery' && !force && !crisisOk) return setCrisisHeld(true);
    } else aiCrisis(body, () => setCrisis(true));
    setCrisisHeld(false);
    const result = moderate(body);
    if (result.level === 'block') {
      setCheck(result);
      update(forFamily(state.familyId, (s) => ({ ...s, chatBlockedCount: s.chatBlockedCount + 1 })));
      return;
    }
    if (result.level === 'nudge' && !force) {
      setCheck(result);
      return;
    }
    setText('');
    setCheck(null);
    // A refused or lost save takes the bubble back off: what was typed goes back in the box, to try again.
    // The same id if this is a retry: a save can land and lose its answer, and then it would post twice.
    const id = retry.current?.text === body ? retry.current.id : uid();
    list.current?.scrollToOffset({ offset: 0, animated: true });
    void save((s) => {
      const chat = withNewRow(s.chat, { memberId: me.id, text: body, id, at: new Date().toISOString() }, { keep: ['at'] });
      return chat === s.chat ? s : { ...s, chat };
    }).then((refused) => {
      retry.current = refused ? { text: body, id } : null;
      if (refused) setText((now) => restoreDraft(now, body));
    });
  };

  const askPause = async () => {
    if (pauseBusy) return;
    const topic = pauseTopic.trim();
    const confirmed = pauseAsked.current === topic;
    if (looksLikeCrisis(topic)) {
      setCrisis(true);
      // A helper is told before it posts that the person it may be about can read this chat, as in the composer: a pause
      // tells the whole family at once.
      if (me.role !== 'recovery' && !confirmed) {
        pauseAsked.current = topic;
        setPauseAudience(true);
        return;
      }
    }
    // Starts with the poster's own name in every language: the server refuses a pause notice that doesn't (see
    // src/lib/pauseNotice.ts), and shows it from the poster it records, reading only the topic and window from it.
    const body = t(topic ? 'pause.messageTopic' : 'pause.message', { name: me.name, topic, window: t(`pause.windows.${pauseFor}`).toLowerCase() });
    // Same respect filter as any message (the server enforces it too): keep the sheet open to reword.
    const result = moderate(body);
    if (result.level === 'block') {
      setPauseCheck(result);
      update(forFamily(state.familyId, (s) => ({ ...s, chatBlockedCount: s.chatBlockedCount + 1 })));
      return;
    }
    if (result.level === 'nudge' && !confirmed) {
      pauseAsked.current = topic;
      setPauseCheck(result);
      return;
    }
    pauseAsked.current = null;
    setPauseAudience(false);
    setPauseCheck(null);
    setPauseFailed(null);
    setPauseBusy(true);
    // No member on the row (memberId 'system' is saved as null): a notice, which the server records as this member's.
    // The same id if this is a retry of the same pause: a save can land and lose its answer, and it would post (and
    // notify the family) twice.
    const id = pauseRetry.current?.text === body ? pauseRetry.current.id : uid();
    pauseRetry.current = { text: body, id };
    const refused = await save((s) => {
      const chat = withNewRow(s.chat, { memberId: 'system', kind: 'pause', text: body, id, at: new Date().toISOString() }, { keep: ['at'] });
      return chat === s.chat ? s : { ...s, chat };
    });
    setPauseBusy(false);
    if (!refused) pauseRetry.current = null;
    if (refused) {
      setPauseFailed(/starts with your own name/.test(refused) ? t('pause.nameChanged') : friendlyError(refused));
      return;
    }
    setPauseOpen(false);
    setPauseTopic('');
  };

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: colors.bg }} behavior={Platform.OS === 'ios' ? 'padding' : undefined} keyboardVerticalOffset={headerHeight}>
      <View style={[styles.guard, { backgroundColor: colors.bridgeSoft }]}>
        <Ionicons name="shield-checkmark" size={14} color={colors.bridge} />
        <Small style={{ flex: 1, color: colors.bridgeDeep }}>
          {t('filterBanner')}
          {watchers.length ? ` ${t('visibleTo', { names: watchers.join(', ') })}` : ''}
          {licensed.map((p) => {
            const shared = releaseStatus(state.members, state.chatReleases, p.orgId).shared.map((m) => m.name);
            return ` ${shared.length ? t('visibleToLicensed', { practice: p.name, names: shared.join(', ') }) : t('visibleToNobody', { practice: p.name })}`;
          })}
        </Small>
      </View>
      <View style={{ paddingHorizontal: space(4), paddingTop: licensed.length ? space(2) : 0 }}>
        <ChatReleasePrompt />
      </View>
      <FlatList
        ref={list}
        ListEmptyComponent={<Small style={{ textAlign: 'center', padding: space(6) }}>{t('emptyChat')}</Small>}
        // Takes the room left over: without it, a long chat squeezes the cards above the composer to nothing.
        style={{ flex: 1 }}
        // Newest first and turned over, so it opens at the latest message and a new one lands in view, however long the
        // chat, with no scrolling to rows that haven't measured yet.
        inverted
        data={newestFirst}
        keyExtractor={(m) => m.id}
        contentContainerStyle={styles.listContent}
        ListFooterComponent={messages.length > shown.length ? <Button small kind="ghost" title={t('showEarlier')} onPress={() => setShowing((n) => n + CHAT_PAGE)} /> : undefined}
        renderItem={({ item, index }) => {
          const prev = newestFirst[index + 1];
          const showDay = !prev || dayKey(new Date(prev.at)) !== dayKey(new Date(item.at));
          const dayLabel = showDay ? <Text style={styles.day}>{fmtDay(dayKey(new Date(item.at)))}</Text> : null;
          if (item.senderStaffId) {
            return (
              <View>
                {dayLabel}
                <View style={styles.msgRow}>
                  <View style={[styles.proAvatar, { backgroundColor: colors.bridgeDeep }]}>
                    <Ionicons name="briefcase" size={14} color="#fff" />
                  </View>
                  <View style={{ maxWidth: '78%', gap: 2 }}>
                    <Small style={{ fontWeight: '700', color: colors.bridgeDeep }}>{staffLabel(item)}</Small>
                    <View style={[styles.bubble, styles.theirs, { backgroundColor: colors.bridgeSoft, borderColor: colors.bridge }]}>
                      {quoteOf(item.replyTo)}
                      <Text style={{ color: colors.ink, fontSize: 15 * z, lineHeight: 20 * z }}>{item.text}</Text>
                    </View>
                    <Small style={{ fontSize: 11 }}>{fmtTime(item.at)}</Small>
                  </View>
                </View>
              </View>
            );
          }
          if (item.memberId === 'system') {
            return (
              <View>
                {dayLabel}
                <View style={styles.system}>
                  <Ionicons name={item.kind === 'pause' ? 'hand-left' : 'information-circle'} size={16} color={colors.plum} />
                  <Small style={{ flex: 1, color: colors.plumDeep }}>{item.kind === 'pause' ? pauseNoticeText(item, state.members, t) : item.text}</Small>
                </View>
              </View>
            );
          }
          const mine = item.memberId === me.id;
          const who = member(item.memberId);
          return (
            <View>
              {dayLabel}
              <View style={[styles.msgRow, mine && { flexDirection: 'row-reverse' }]}>
                {!mine ? <Avatar member={who} size={28} /> : null}
                <View style={{ maxWidth: '78%', gap: 2, alignItems: mine ? 'flex-end' : 'flex-start' }}>
                  {!mine ? <Small style={{ fontWeight: '700', color: who ? textColor(who.color) : colors.ink }}>{memberName(item.memberId)}</Small> : null}
                  <View style={[styles.bubble, { maxWidth: '100%' }, mine ? [styles.mine, { backgroundColor: colors.bridge }] : styles.theirs]}>
                    <Text style={{ color: mine ? '#fff' : colors.ink, fontSize: 15 * z, lineHeight: 20 * z }}>{item.text}</Text>
                  </View>
                  <Small style={{ fontSize: 11 }}>{fmtTime(item.at)}</Small>
                </View>
              </View>
            </View>
          );
        }}
      />

      {/* Above the composer and able to scroll: together with the filter's card, the keyboard would push help off screen. */}
      <ScrollView style={{ flexGrow: 0, maxHeight: '55%' }} keyboardShouldPersistTaps="handled">
      {crisis ? <CrisisNotice note={crisisHeld ? t('crisisAudience') : undefined} onDismiss={() => { setCrisis(false); setCrisisHeld(false); }} /> : null}
      {crisisHeld ? <View style={{ paddingHorizontal: space(3), paddingBottom: space(2) }}><Button small kind="ghost" title={t('check.sendAnyway')} onPress={() => send(false, true)} /></View> : null}
      {check ? (
        <View style={[styles.check, { backgroundColor: check.level === 'block' ? colors.coralSoft : colors.sunriseSoft }]}>
          <Row style={{ alignItems: 'flex-start' }}>
            <Ionicons name={check.level === 'block' ? 'hand-left' : 'alert-circle'} size={20} color={check.level === 'block' ? colors.coral : colors.sunrise} />
            <View style={{ flex: 1, gap: 4 }}>
              <Body style={{ fontWeight: '700' }}>{check.level === 'block' ? t('check.blocked') : t('check.nudge')}</Body>
              {check.reasons.map((r) => (
                <Small key={r}>• {t(`moderation:reasons.${r}`)}</Small>
              ))}
              {check.suggestion ? <Small style={{ color: colors.ink, marginTop: 2 }}>{t(`moderation:suggestions.${check.suggestion}`)}</Small> : null}
            </View>
          </Row>
          <Row style={{ flexWrap: 'wrap', marginTop: space(2), gap: 8 }}>
            <Button small kind="secondary" icon="sparkles" title={t('check.reword')} onPress={() => { router.push({ pathname: '/(tabs)/coach', params: { reword: carryText(text) } }); setText(''); setCheck(null); }} />
            {check.level === 'nudge' ? <Button small kind="ghost" title={t('check.sendAnyway')} onPress={() => send(true, true)} /> : null}
            <Button small kind="ghost" title={t('common:actions.edit')} onPress={() => setCheck(null)} />
          </Row>
        </View>
      ) : null}

      {tooLong ? <Small style={{ color: colors.coralDeep, paddingHorizontal: space(4) }}>{t('common:errors.tooLong', { max: LIMITS.message })}</Small> : null}
      </ScrollView>
      <View style={styles.composer}>
        <Pressable accessibilityRole="button" accessibilityLabel={t('pause.title')} onPress={() => { setPauseCheck(null); setPauseFailed(null); setPauseOpen(true); }} style={styles.pauseBtn}>
          <Ionicons name="hand-left-outline" size={20} color={colors.plum} />
        </Pressable>
        <TextInput
          value={text}
          onChangeText={(v) => { setText(limitTyped(text, v, LIMITS.message)); if (check) setCheck(null); setCrisisHeld(false); setTooLong(false); }}
          placeholder={t('placeholder')}
          placeholderTextColor="#9AA5B1"
          style={[styles.input, z > 1 && { fontSize: 15 * z, minHeight: 48 }]}
          multiline
          onSubmitEditing={() => send()}
        />
        <Pressable accessibilityRole="button" accessibilityLabel={t('common:actions.send')} aria-disabled={!text.trim()} onPress={() => send()} style={[styles.sendBtn, { backgroundColor: colors.bridge }, !text.trim() && { opacity: 0.4 }]} disabled={!text.trim()}>
          <Ionicons name="arrow-up" size={20} color="#fff" />
        </Pressable>
      </View>

      <Sheet visible={pauseOpen} onClose={() => { setPauseOpen(false); pauseRetry.current = null; }} title={t('pause.title')}>
        <Body>{t('pause.explainer')}</Body>
        <Field label={t('pause.topicLabel')} value={pauseTopic} onChangeText={(v) => { setPauseTopic(v); setPauseCheck(null); setPauseAudience(false); }} placeholder={t('pause.topicPlaceholder')} maxLength={300} />
        <Chips options={PAUSE_WINDOWS} value={pauseFor} onChange={setPauseFor} labels={{ '1h': t('pause.windows.1h'), tonight: t('pause.windows.tonight'), '24h': t('pause.windows.24h') }} />
        {pauseCheck ? (
          <View style={[styles.check, { marginHorizontal: 0, backgroundColor: colors.coralSoft }]}>
            <Row style={{ alignItems: 'flex-start' }}>
              <Ionicons name="hand-left" size={20} color={colors.coral} />
              <View style={{ flex: 1, gap: 4 }}>
                <Body style={{ fontWeight: '700' }}>{pauseCheck.level === 'block' ? t('check.blocked') : t('check.nudge')}</Body>
                {pauseCheck.reasons.map((r) => (
                  <Small key={r}>• {t(`moderation:reasons.${r}`)}</Small>
                ))}
                {pauseCheck.suggestion ? <Small style={{ color: colors.ink, marginTop: 2 }}>{t(`moderation:suggestions.${pauseCheck.suggestion}`)}</Small> : null}
              </View>
            </Row>
          </View>
        ) : null}
        {pauseAudience ? (
          <>
            <Small style={{ color: colors.ink }}>{t('crisisAudience')}</Small>
            {/* The crisis card is behind this sheet. */}
            <Button small kind="secondary" icon="medkit" title={t('subscription:safety.open')} onPress={() => { setPauseOpen(false); pauseRetry.current = null; router.push('/tools/crisis'); }} />
          </>
        ) : null}
        {pauseFailed ? <Small style={{ color: colors.coralDeep }}>{pauseFailed}</Small> : null}
        <Button title={pauseBusy ? t('common:actions.oneMoment') : pauseCheck?.level !== 'block' && (pauseAudience || pauseCheck?.level === 'nudge') ? t('check.sendAnyway') : t('pause.post')} icon="hand-left" disabled={pauseBusy} onPress={askPause} />
      </Sheet>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  quote: { borderLeftWidth: 3, borderLeftColor: colors.line, paddingLeft: 8, marginBottom: 6 },
  proAvatar: { width: 28, height: 28, borderRadius: 14, alignItems: 'center', justifyContent: 'center' },
  guard: { flexDirection: 'row', gap: 6, alignItems: 'center', paddingHorizontal: space(4), paddingVertical: 8, backgroundColor: colors.bridgeSoft },
  listContent: { padding: space(4), gap: space(3), width: '100%', maxWidth: 760, alignSelf: 'center' },
  day: { textAlign: 'center', color: colors.muted, fontSize: 12, fontWeight: '700', marginVertical: space(2) },
  system: { flexDirection: 'row', gap: 8, alignItems: 'center', backgroundColor: colors.plumSoft, padding: space(3), borderRadius: radius.md },
  msgRow: { flexDirection: 'row', gap: 8, alignItems: 'flex-end' },
  bubble: { paddingHorizontal: 14, paddingVertical: 9, borderRadius: 18 },
  mine: { backgroundColor: colors.bridge, borderBottomRightRadius: 4 },
  theirs: { backgroundColor: colors.card, borderWidth: 1, borderColor: colors.line, borderBottomLeftRadius: 4 },
  check: { marginHorizontal: space(3), marginBottom: space(2), padding: space(3), borderRadius: radius.md },
  composer: { flexDirection: 'row', alignItems: 'flex-end', gap: 8, padding: space(3), borderTopWidth: 1, borderTopColor: colors.line, backgroundColor: colors.card },
  pauseBtn: { width: 40, height: 40, borderRadius: 20, backgroundColor: colors.plumSoft, alignItems: 'center', justifyContent: 'center' },
  input: { flex: 1, minHeight: 40, maxHeight: 120, backgroundColor: colors.bg, borderRadius: 20, paddingHorizontal: 14, paddingTop: 10, paddingBottom: 10, fontSize: 15, color: colors.ink },
  sendBtn: { width: 40, height: 40, borderRadius: 20, backgroundColor: colors.bridge, alignItems: 'center', justifyContent: 'center' },
});
