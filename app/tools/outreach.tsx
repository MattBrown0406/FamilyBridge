import { Ionicons } from '@expo/vector-icons';
import { Stack, router } from 'expo-router';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Platform, Pressable, Share, StyleSheet, Switch, Text, View } from 'react-native';
import { useAiConsent } from '@/components/AiConsent';
import { FreeLeft, PlusUpsell, usePlus } from '@/components/PlusUpsell';
import { useFreeAi } from '@/lib/freeAi';
import { EmergencyButtons } from '@/components/safety/SafetyBits';
import { useTogether } from '@/components/together/useTogether';
import { Avatar, Body, Button, Card, Chips, Empty, Field, H2, type IconName, Intro, Label, MemberPicker, Row, Screen, Section, Sheet, Small } from '@/components/ui';
import { dayKey, relTime } from '@/lib/dates';
import { friendlyError } from '@/lib/errors';
import { uid } from '@/lib/id';
import { clip } from '@/lib/limits';
import { demoSuggestion, suggestTexts, type OutreachSuggestion } from '@/lib/outreach';
import { contactLoad, contactsSince, onDuty, textTips } from '@/lib/safety';
import { useFamily } from '@/store/FamilyStore';
import { colors, radius, space } from '@/theme';
import type { LovedOneMood, OutreachMessage } from '@/types';

const MOODS: LovedOneMood[] = ['calm', 'receptive', 'remorseful', 'defensive', 'angry', 'intoxicated', 'withdrawn'];
const CHANNEL_ICON: Record<string, IconName> = { text: 'chatbubble', call: 'call', phone: 'call', visit: 'home', in_person: 'people', other: 'ellipsis-horizontal-circle' };
const WEEKDAYS = [0, 1, 2, 3, 4, 5, 6];

/** One voice outside the app: texts that land, a family rotation, and everyone's contact in one place. */
export default function Outreach() {
  const { t, i18n } = useTranslation('safety');
  const { t: ti } = useTranslation('insights');
  const { state, me, member, update, save, mode } = useFamily();
  const { lovedName, helper } = useTogether();
  const plus = usePlus();
  // Free families: a few rewrites a day, then the upgrade card.
  const free = useFreeAi('outreach', plus);
  const ai = useAiConsent();
  const [draft, setDraft] = useState('');
  const [theirs, setTheirs] = useState('');
  const [busy, setBusy] = useState<'rewrite' | 'reply' | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [upsell, setUpsell] = useState(false);
  const [ideas, setIdeas] = useState<{ action: 'rewrite' | 'reply'; s: OutreachSuggestion } | null>(null);
  const [sent, setSent] = useState(false);
  // On the web with no share sheet the message is only copied: say so (it isn't logged as sent), or that it couldn't be.
  const [copied, setCopied] = useState<'ok' | 'failed' | null>(null);
  const [mood, setMood] = useState<LovedOneMood | null>(null);
  const [help, setHelp] = useState(false);
  const [logged, setLogged] = useState(false);
  // The message went out but the family log refused it: say so instead of "Logged".
  const [logErr, setLogErr] = useState<string | null>(null);
  // Logging their reply waits for the store: a refused one keeps the form, with the reason.
  const [replySaving, setReplySaving] = useState(false);
  const replySavingNow = useRef(false);
  const [replyErr, setReplyErr] = useState<string | null>(null);
  // One id for the reply being logged: a refused save can still have inserted it, so Log again updates that row.
  const replyId = useRef<string | null>(null);
  const [quick, setQuick] = useState<'call' | 'visit' | null>(null);
  const [quickNote, setQuickNote] = useState('');
  const [editDay, setEditDay] = useState<number | null>(null);
  // One request at a time: the allowance check can await before the buttons show busy, so a double tap waits here.
  const asking = useRef(false);

  if (!helper) {
    return (
      <Screen>
        <Stack.Screen options={{ title: t('outreach.title') }} />
        <Empty icon="chatbubbles" title={t('outreach.title')} body={t('outreach.helpersOnly', { name: lovedName })} />
      </Screen>
    );
  }

  const now = new Date();
  const load = contactLoad(state, now);
  const duty = onDuty(state, now);
  const week = contactsSince(state, 24 * 7, now);
  const tips = draft.trim().length >= 12 ? textTips(draft) : [];
  const helpers = state.members.filter((m) => m.role !== 'recovery' && m.role !== 'professional' && !m.left && m.status !== 'pending');
  const weekday = (d: number) => new Date(2026, 0, 4 + d).toLocaleDateString(i18n.language === 'es' ? 'es' : 'en-US', { weekday: 'short' });

  const ask = async (action: 'rewrite' | 'reply') => {
    if (asking.current) return;
    asking.current = true;
    try {
      await askNow(action);
    } finally {
      asking.current = false;
    }
  };
  const askNow = async (action: 'rewrite' | 'reply') => {
    setErr(null);
    setUpsell(false);
    if (mode !== 'synced') {
      setIdeas({ action, s: demoSuggestion(action) });
      return;
    }
    // Read the free allowance first if it isn't known yet, so someone with none left goes straight to the upgrade.
    if (free.usedUp || (!plus && free.left === null && (await free.refresh()) === 0)) {
      setUpsell(true);
      return;
    }
    if (!(await ai.request())) return;
    setBusy(action);
    try {
      const s = await suggestTexts({ action, familyId: state.familyId!, draft: draft.trim() || undefined, theirMessage: action === 'reply' ? theirs.trim() : undefined });
      setIdeas({ action, s });
    } catch (e) {
      const code = e instanceof Error ? e.message : 'offline';
      if (code === 'free_limit' || code === 'plus_required') {
        free.markUsedUp(code === 'free_limit' ? 'free_limit' : null);
        setUpsell(true);
      }
      else setErr(t(`outreach.errors.${['limit', 'busy', 'ai_consent_required', 'not_configured'].includes(code) ? code : 'offline'}`));
    } finally {
      if (!plus) void free.refresh();
      setBusy(null);
    }
  };

  // Logs a message that went out; "Logged" shows only once the family's log has it.
  const log = async (channel: OutreachMessage['channel'], body: string) => {
    const refused = await save((s) => ({ ...s, outreach: [...s.outreach, { id: uid(), memberId: me.id, channel, body: clip(body, 2000), sentAt: new Date().toISOString() }] }));
    if (refused) setLogErr(friendlyError(refused));
    else setSent(true);
  };

  const send = async () => {
    const message = draft.trim();
    if (!message) return;
    if (Platform.OS === 'web') {
      const nav = globalThis.navigator as Navigator | undefined;
      setCopied(null);
      setLogErr(null);
      if (nav?.share) {
        // Closed, refused or failed: nothing was sent, so it isn't logged.
        const shared = await nav.share({ text: message }).then(() => true, () => false);
        if (!shared) return;
        await log('text', message);
        return;
      }
      // No share sheet (Firefox, Chrome on Linux): copy it to paste into their messages. A copy alone isn't a message
      // sent, so it isn't logged as reaching out.
      const ok = nav?.clipboard?.writeText ? await nav.clipboard.writeText(message).then(() => true, () => false) : false;
      setCopied(ok ? 'ok' : 'failed');
      return;
    }
    setLogErr(null);
    const r = await Share.share({ message }).catch(() => null);
    // iOS reports a dismissed sheet; anything else counts as sent.
    if (r && r.action !== Share.dismissedAction) await log('text', message);
  };

  const logReply = async () => {
    if (!theirs.trim() || !mood || replySavingNow.current) return;
    replySavingNow.current = true;
    setReplySaving(true);
    setReplyErr(null);
    const id = (replyId.current ??= uid());
    const refused = await save((s) => {
      const entry = { id, memberId: me.id, day: dayKey(), channel: 'text' as const, theirMood: mood, helpMentioned: help, summary: t('outreach.replySummary', { name: lovedName, text: clip(theirs.trim(), 3500) }), source: 'outreach' as const };
      const kept = s.conversations.some((c) => c.id === id);
      return { ...s, conversations: kept ? s.conversations.map((c) => (c.id === id ? entry : c)) : [...s.conversations, entry] };
    });
    replySavingNow.current = false;
    setReplySaving(false);
    if (refused) setReplyErr(friendlyError(refused));
    else {
      replyId.current = null;
      setLogged(true);
    }
  };

  const setRotation = (day: number, memberId: string | null) => {
    update((s) => {
      const next = { ...s.outreachRotation };
      if (memberId) next[String(day)] = memberId;
      else delete next[String(day)];
      return { ...s, outreachRotation: next };
    });
    setEditDay(null);
  };

  const last = load.last;
  return (
    <Screen>
      <Stack.Screen options={{ title: t('outreach.title') }} />
      <Intro icon="chatbubbles" color={colors.bridge}>{t('outreach.intro', { name: lovedName })}</Intro>

      <Card style={{ gap: space(2) }}>
        {duty ? (
          <Row>
            <Ionicons name="calendar" size={18} color={colors.bridge} />
            <Body style={{ flex: 1, fontWeight: '700' }}>{duty.id === me.id ? t('outreach.yourDay', { name: lovedName }) : t('outreach.theirDay', { who: duty.name, name: lovedName })}</Body>
          </Row>
        ) : null}
        <Row>
          <Ionicons name="time" size={18} color={colors.muted} />
          <Body style={{ flex: 1 }}>
            {last
              ? t(`outreach.last.${last.kind === 'outreach' ? last.channel : 'talk'}`, { who: last.memberId === me.id ? t('outreach.you') : member(last.memberId)?.name ?? '', when: relTime(last.at) })
              : t('outreach.noContact')}
          </Body>
        </Row>
        {load.busy ? (
          <Card tint={colors.sunriseSoft} style={{ padding: space(3) }}>
            <Body>{t('outreach.busy', { count: load.today, name: lovedName })}</Body>
          </Card>
        ) : null}
      </Card>

      <Section title={t('outreach.composeTitle', { name: lovedName })}>
        <Card style={{ gap: space(3) }}>
          <Field placeholder={t('outreach.placeholder', { name: lovedName })} value={draft} onChangeText={(v) => { setDraft(v); setSent(false); setCopied(null); setLogErr(null); }} multiline maxLength={1500} />
          {tips.length ? (
            <View style={{ gap: 6 }}>
              {tips.map((tip) => (
                <Row key={tip} style={{ alignItems: 'flex-start' }}>
                  <Ionicons name="bulb" size={16} color={colors.sunrise} style={{ marginTop: 2 }} />
                  <Small style={{ flex: 1, color: colors.ink }}>{t(`outreach.tips.${tip}`)}</Small>
                </Row>
              ))}
            </View>
          ) : draft.trim().length >= 12 ? (
            <Row>
              <Ionicons name="checkmark-circle" size={16} color={colors.sage} />
              <Small style={{ flex: 1, color: colors.ink }}>{t('outreach.tips.good')}</Small>
            </Row>
          ) : null}
          <Button kind="secondary" icon="sparkles" title={busy === 'rewrite' ? t('common:actions.oneMoment') : t('outreach.kinder')} disabled={!draft.trim() || !!busy} onPress={() => ask('rewrite')} />
          {!plus && mode === 'synced' ? <FreeLeft kind="outreach" left={free.left} /> : null}
          <Button icon="send" title={t('outreach.send')} disabled={!draft.trim()} onPress={send} />
          {sent ? <Small style={{ color: colors.sageDeep }}>{t('outreach.sent')}</Small> : null}
          {logErr ? <Small style={{ color: colors.coralDeep }}>{t('outreach.sentNotLogged', { reason: logErr })}</Small> : null}
          {copied === 'ok' ? <Small style={{ color: colors.ink }}>{t('outreach.copied')}</Small> : copied === 'failed' ? <Small style={{ color: colors.coralDeep }}>{t('outreach.copyFailed')}</Small> : null}
          <Small>{t('outreach.sendNote', { name: lovedName })}</Small>
        </Card>
      </Section>

      {upsell ? <PlusUpsell feature="outreach" usedUp={free.usedUp && free.hadFree} /> : null}
      {err ? <Small style={{ color: colors.coralDeep }}>{err}</Small> : null}

      {ideas ? (
        <Section title={t(ideas.action === 'reply' ? 'outreach.replyIdeas' : 'outreach.ideas')}>
          <View style={{ gap: space(2.5) }}>
            {mode !== 'synced' ? <Small>{t('outreach.demoNote')}</Small> : null}
            {ideas.s.safety ? (
              <Card tint={colors.coralSoft} style={{ gap: space(2) }}>
                <Body style={{ fontWeight: '700', color: colors.coralDeep }}>{ideas.s.safetyNote || t('outreach.safetyDefault')}</Body>
                <EmergencyButtons lines={['call911', 'call988']} />
              </Card>
            ) : null}
            {ideas.s.versions.map((v, i) => (
              <Card key={i} style={{ gap: space(2) }}>
                <Body style={{ fontStyle: 'italic' }}>“{v.text}”</Body>
                {v.why ? <Small>{v.why}</Small> : null}
                <Button small kind="ghost" icon="checkmark" title={t('outreach.useThis')} onPress={() => { setDraft(v.text); setSent(false); setCopied(null); setLogErr(null); setIdeas(null); }} />
              </Card>
            ))}
            {ideas.s.avoid ? (
              <Row style={{ alignItems: 'flex-start' }}>
                <Ionicons name="close-circle" size={16} color={colors.coral} style={{ marginTop: 2 }} />
                <Small style={{ flex: 1, color: colors.ink }}>{ideas.s.avoid}</Small>
              </Row>
            ) : null}
          </View>
        </Section>
      ) : null}

      <Section title={t('outreach.repliedTitle', { name: lovedName })}>
        <Card style={{ gap: space(3) }}>
          <Field placeholder={t('outreach.repliedPlaceholder', { name: lovedName })} value={theirs} onChangeText={(v) => { setTheirs(v); setLogged(false); }} multiline maxLength={1500} />
          <Button kind="secondary" icon="sparkles" title={busy === 'reply' ? t('common:actions.oneMoment') : t('outreach.helpAnswer')} disabled={!theirs.trim() || !!busy} onPress={() => ask('reply')} />
          {theirs.trim() ? (
            logged ? (
              <Small style={{ color: colors.sageDeep }}>{t('outreach.logged')}</Small>
            ) : (
              <View style={{ gap: space(2) }}>
                <Label>{t('outreach.howSeemed', { name: lovedName })}</Label>
                <Chips options={MOODS} value={mood} onChange={setMood} labels={Object.fromEntries(MOODS.map((m) => [m, ti(`moods.${m}`)]))} />
                <Row>
                  <Body style={{ flex: 1 }}>{t('outreach.helpMentioned')}</Body>
                  <Switch value={help} onValueChange={setHelp} accessibilityLabel={t('outreach.helpMentioned')} />
                </Row>
                {replyErr ? <Small style={{ color: colors.coralDeep }}>{replyErr}</Small> : null}
                <Button small icon="bookmark" title={replySaving ? t('common:actions.oneMoment') : t('outreach.logReply')} disabled={!mood || replySaving} onPress={logReply} />
              </View>
            )
          ) : null}
        </Card>
      </Section>

      <Section title={t('outreach.quickTitle')}>
        <Row style={{ gap: space(2) }}>
          <Button small kind="secondary" icon="call" title={t('outreach.called')} onPress={() => setQuick('call')} style={{ flex: 1 }} />
          <Button small kind="secondary" icon="home" title={t('outreach.saw')} onPress={() => setQuick('visit')} style={{ flex: 1 }} />
        </Row>
      </Section>

      <Section title={t('outreach.rotationTitle')}>
        <Card style={{ gap: space(3) }}>
          <Small>{t('outreach.rotationWhy', { name: lovedName })}</Small>
          <View style={styles.days}>
            {WEEKDAYS.map((d) => {
              const who = state.outreachRotation[String(d)] ? member(state.outreachRotation[String(d)]) : undefined;
              const today = d === now.getDay();
              return (
                <Pressable key={d} accessibilityRole="button" accessibilityLabel={`${weekday(d)}: ${who?.name ?? t('outreach.nobody')}`} onPress={() => setEditDay(d)} style={[styles.day, today && { borderColor: colors.bridge }]}>
                  <Text style={[styles.dayName, today && { color: colors.bridge }]}>{weekday(d)}</Text>
                  {who ? <Avatar member={who} size={26} /> : <Ionicons name="add-circle-outline" size={26} color={colors.muted} />}
                </Pressable>
              );
            })}
          </View>
        </Card>
      </Section>

      <Section title={t('outreach.weekTitle')}>
        {week.length ? (
          <Card style={{ gap: space(3) }}>
            {week.map((c) => (
              <Row key={c.id} style={{ alignItems: 'flex-start' }}>
                <Avatar member={member(c.memberId)} size={28} />
                <View style={{ flex: 1, gap: 2 }}>
                  <Row style={{ gap: 6 }}>
                    <Ionicons name={CHANNEL_ICON[c.channel] ?? 'chatbubble'} size={14} color={colors.muted} />
                    <Small style={{ color: colors.ink, fontWeight: '700' }}>{member(c.memberId)?.name ?? ''}</Small>
                    <Small>· {relTime(c.at)}</Small>
                  </Row>
                  {c.text ? <Small numberOfLines={2}>{c.text}</Small> : null}
                </View>
              </Row>
            ))}
          </Card>
        ) : (
          <Card><Small>{t('outreach.weekEmpty')}</Small></Card>
        )}
      </Section>

      <Sheet visible={quick !== null} onClose={() => setQuick(null)} title={quick === 'visit' ? t('outreach.saw') : t('outreach.called')}>
        <Field label={t('outreach.quickNote')} placeholder={t('outreach.quickPlaceholder')} value={quickNote} onChangeText={setQuickNote} multiline maxLength={500} />
        <Button icon="bookmark" title={t('outreach.quickSave')} onPress={() => { log(quick ?? 'call', quickNote.trim()); setQuickNote(''); setQuick(null); }} />
        <Small>{t('outreach.quickTip')}</Small>
      </Sheet>

      <Sheet visible={editDay !== null} onClose={() => setEditDay(null)} title={editDay !== null ? t('outreach.whoOn', { day: weekday(editDay) }) : ''}>
        <MemberPicker value={editDay !== null ? state.outreachRotation[String(editDay)] ?? '' : ''} onChange={(id) => editDay !== null && setRotation(editDay, id)} only={helpers.map((m) => m.id)} />
        <Button kind="ghost" icon="close-circle" title={t('outreach.nobody')} onPress={() => editDay !== null && setRotation(editDay, null)} />
        <H2 style={{ fontSize: 15 }}>{t('outreach.rotationTipTitle')}</H2>
        <Small>{t('outreach.rotationTip', { name: lovedName })}</Small>
      </Sheet>
    </Screen>
  );
}

const styles = StyleSheet.create({
  days: { flexDirection: 'row', justifyContent: 'space-between', gap: 4 },
  day: { flex: 1, alignItems: 'center', gap: 6, paddingVertical: space(2), borderRadius: radius.md, borderWidth: 1.5, borderColor: colors.line },
  dayName: { fontSize: 12, fontWeight: '700', color: colors.muted },
});
