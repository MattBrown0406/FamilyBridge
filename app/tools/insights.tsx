import { Ionicons } from '@expo/vector-icons';
import { callNumber } from '@/components/callNumber';
import { CrisisNotice } from '@/components/safety/CrisisNotice';
import { looksLikeCrisis } from '@/lib/coach';
import { Stack, router } from 'expo-router';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, Switch, View } from 'react-native';
import { Avatar, Body, Button, Card, Chips, Empty, Field, H2, Intro, Label, Pill, Row, Screen, Section, Sheet, Small, TextCol } from '@/components/ui';
import { dayKey, fmtDay, relTime } from '@/lib/dates';
import { serverNowMs } from '@/lib/serverClock';
import { uid } from '@/lib/id';
import { forFamily } from '@/lib/familyGuard';
import { LIMITS, limitTyped } from '@/lib/limits';
import { friendlyError } from '@/lib/errors';
import { InsightsFreeLimit, refreshInsights } from '@/lib/insights';
import { insightMoments, insightNextStep } from '@/lib/insightView';
import { carryText } from '@/lib/talk';
import { useCrisisCheck } from '@/lib/crisisCheck';
import { supabase } from '@/lib/supabase';
import { useAiConsent } from '@/components/AiConsent';
import { FreeLeft, PlusUpsell, usePlus } from '@/components/PlusUpsell';
import { ShiftsCard } from '@/components/shifts/ShiftsCard';
import { FamilyPatternsCard } from '@/components/insights/FamilyPatternsCard';
import { useFreeAi } from '@/lib/freeAi';
import { recoveryMember } from '@/lib/scores';
import { useFamily } from '@/store/FamilyStore';
import { colors, space } from '@/theme';
import type { ConversationLog, InsightData, LovedOneMood } from '@/types';

const SEV = { low: colors.muted, medium: colors.sunrise, high: colors.coral };
const CHANNELS: readonly ConversationLog['channel'][] = ['in_person', 'phone', 'text', 'other'];
const MOODS: readonly LovedOneMood[] = ['calm', 'receptive', 'remorseful', 'defensive', 'angry', 'intoxicated', 'withdrawn'];

export default function Insights() {
  const { t } = useTranslation('insights');
  const { state, me, member, mode, update, refresh: reload } = useFamily();
  const ai = useAiConsent();
  // The model's crisis check, after the instant word check (src/lib/crisisCheck.ts).
  const aiCrisis = useCrisisCheck();
  const plus = usePlus();
  // Free families: one on-demand read a month, so they can see what Insights does.
  const free = useFreeAi('insights', plus);
  const live = mode === 'synced';
  const loved = recoveryMember(state);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [logOpen, setLogOpen] = useState(false);
  // A conversation note that sounds like an emergency: help is offered as it is saved.
  const [logCrisis, setLogCrisis] = useState(false);
  const [channel, setChannel] = useState<ConversationLog['channel']>('in_person');
  const [mood, setMood] = useState<LovedOneMood>('calm');
  const [help, setHelp] = useState(false);
  const [summary, setSummary] = useState('');
  const [showAll, setShowAll] = useState(false);
  // One read at a time: the allowance check can await before the button shows busy, so a double tap waits here.
  const reading = useRef(false);
  // The family open now, for the delayed re-read after a saved note.
  const familyNow = useRef(state.familyId);
  familyNow.current = state.familyId;

  if (me.role === 'recovery') {
    return (
      <Screen>
        <Stack.Screen options={{ title: t('title') }} />
        <Empty icon="sparkles-outline" title={t('notForYou.title')} body={t('notForYou.body')} />
      </Screen>
    );
  }

  const latest = state.insightsEnabled ? state.insights?.[0] : undefined;
  const d: InsightData | undefined = latest?.data;
  const lovedName = loved?.name ?? t('lovedOne');
  const convos = [...(state.conversations ?? [])].sort((a, b) => b.day.localeCompare(a.day));

  const setEnabled = async (on: boolean) => {
    const fid = state.familyId;
    setErr('');
    if (on && live && !(await ai.request())) return;
    if (live && supabase && state.familyId) {
      const { error } = await supabase.rpc('set_insights_enabled', { p_family: state.familyId, p_on: on });
      if (error) return setErr(friendlyError(error.message));
      await reload();
    } else update(forFamily(fid, (s) => ({ ...s, insightsEnabled: on })));
  };

  const refresh = async () => {
    if (reading.current) return;
    reading.current = true;
    try {
      await readNow();
    } finally {
      reading.current = false;
    }
  };

  const readNow = async () => {
    // The family this read is for: a read that ends after the person moved to another family is dropped.
    const fid = state.familyId;
    setErr('');
    // Read the free allowance first if it isn't known yet, so a family with none left goes straight to the upgrade.
    if (live && (await free.checkUsedUp())) {
      router.push('/tools/subscription');
      return;
    }
    if (live && !(await ai.request())) return;
    if (!live || !state.familyId) {
      update(forFamily(fid, (s) => ({ ...s, insights: (s.insights ?? []).map((x, i) => (i === 0 ? { ...x, createdAt: new Date().toISOString() } : x)) })));
      return;
    }
    setBusy(true);
    try {
      const ins = await refreshInsights(state.familyId);
      update(forFamily(fid, (s) => ({ ...s, insights: [ins, ...(s.insights ?? [])].slice(0, 5) })));
    } catch (e) {
      // Another family is open now: its screen shows none of this read's count, upgrade card or error.
      if (familyNow.current !== fid) return;
      if (e instanceof InsightsFreeLimit) free.markUsedUp(e.reason);
      const m = e instanceof Error ? e.message : '';
      setErr(m === 'not_enough' ? t('notEnough') : m === 'insights_off' ? t('off.body', { name: lovedName }) : m || t('failed'));
    } finally {
      if (!plus && familyNow.current === fid) void free.refresh();
      setBusy(false);
    }
  };

  const saveLog = () => {
    const x: ConversationLog = { id: uid(), memberId: me.id, day: dayKey(), channel, theirMood: mood, helpMentioned: help, summary: summary.trim(), source: 'manual' };
    update((s) => ({ ...s, conversations: [x, ...(s.conversations ?? [])] }));
    setLogCrisis(looksLikeCrisis(x.summary));
    aiCrisis(x.summary, () => setLogCrisis(true));
    setLogOpen(false);
    // A mention of help matters for the family's next step: with Plus, re-read the family's situation right away. (A free
    // family's one read a month stays theirs to start.)
    // Only for the family the note was saved in: after a move to another family the read is not started at all.
    const fid = state.familyId;
    if (help && live && plus && state.insightsEnabled) setTimeout(() => {
        if (familyNow.current === fid) void refresh();
      }, 1500);
    setSummary('');
    setHelp(false);
    setMood('calm');
  };

  const myCoaching = d?.coaching.find((c) => c.memberId === me.id);
  const others = d?.coaching.filter((c) => c.memberId !== me.id) ?? [];
  // What was said, and when, and one next step. No readiness rating or ranking of relatives (the coaching playbook).
  const moments = insightMoments(d);
  const step = insightNextStep(d);

  return (
    <Screen>
      <Stack.Screen options={{ title: t('title') }} />
      {/* A safety warning from the latest read comes first, before anything else on the screen (Today links here). */}
      {d?.safety ? (
        <Card tint={colors.coralSoft} style={{ gap: space(2), borderColor: colors.coral }}>
          <Row>
            <Ionicons name="warning" size={20} color={colors.coral} />
            <H2 style={{ flex: 1, color: colors.coralDeep }}>{t('safety')}</H2>
          </Row>
          <Body>{d.safety}</Body>
          <Row style={{ gap: 8, flexWrap: 'wrap' }}>
            <Button small kind="danger" icon="call" title="911" onPress={() => callNumber('911')} />
            <Button small kind="danger" icon="chatbubble" title="988" onPress={() => callNumber('988')} />
          </Row>
        </Card>
      ) : null}
      <Intro icon="sparkles" color={colors.plum}>
        {t('intro', { name: lovedName })}
      </Intro>
      {/* What changed lately: plain arithmetic on what the family logs, so it is here for every family, Plus or not. */}
      <ShiftsCard />
      <FamilyPatternsCard />
      {live && !plus ? (free.usedUp ? <PlusUpsell feature="insights" usedUp={free.hadFree} /> : <FreeLeft kind="insights" left={free.left} />) : null}


      {!state.insightsEnabled ? (
        <Card style={{ gap: space(3) }}>
          <H2>{t('off.title')}</H2>
          <Body>{t('off.body', { name: lovedName })}</Body>
          <Small>{t('off.note')}</Small>
          <Button title={t('off.turnOn')} icon="sparkles" onPress={() => setEnabled(true)} />
        </Card>
      ) : !d ? (
        <Card style={{ gap: space(3) }}>
          <H2>{t('first.title')}</H2>
          <Body>{t('first.body', { name: lovedName })}</Body>
          <Button title={t('refresh')} icon="sparkles" onPress={refresh} disabled={busy} />
        </Card>
      ) : (
        <>
          <Card style={{ gap: space(3) }}>
            <Label>{t('updated', { when: latest ? relTime(latest.createdAt, new Date(serverNowMs())) : '' })}</Label>
            <H2>{d.headline}</H2>
          </Card>

          {moments.length ? (
            <Section title={t('said.title')}>
              <Card style={{ gap: space(3) }}>
                {moments.map((s) => (
                  <View key={s.quote} style={{ borderLeftWidth: 3, borderLeftColor: colors.plum, paddingLeft: space(3), gap: 2 }}>
                    <Body style={{ fontStyle: 'italic' }}>“{s.quote}”</Body>
                    <Small>{s.source}</Small>
                    {s.meaning ? <Small style={{ color: colors.ink }}>{s.meaning}</Small> : null}
                  </View>
                ))}
              </Card>
            </Section>
          ) : null}

          {step ? (
            <Section title={t('nextStep.title')}>
              <Card tint={colors.bridgeSoft} style={{ gap: space(1.5) }}>
                <Body>{step}</Body>
                <Button small kind="secondary" icon="chatbubbles" title={t('nextStep.practice')} onPress={() => router.push({ pathname: '/tools/rehearse', params: { topic: carryText(step) } })} />
              </Card>
            </Section>
          ) : null}

          <Section title={t('coaching.forYou')}>
            {myCoaching ? (
              <Card tint={colors.bridgeSoft} style={{ gap: space(2) }}>
                <Label style={{ color: colors.sageDeep }}>{t('coaching.working')}</Label>
                <Body>{myCoaching.working}</Body>
                {myCoaching.shifts.map((s) => (
                  <View key={s.said} style={{ gap: 2 }}>
                    <Body style={{ textDecorationLine: 'line-through', color: colors.muted }}>“{s.said}”</Body>
                    <Body>→ “{s.instead}”</Body>
                  </View>
                ))}
                <Label>{t('coaching.next')}</Label>
                <Body style={{ fontWeight: '700' }}>“{myCoaching.nextLine}”</Body>
              </Card>
            ) : (
              <Small>{t('coaching.none')}</Small>
            )}
          </Section>

          {others.length ? (
            <Section title={t('coaching.family')} action={<Button small kind="ghost" title={showAll ? t('less') : t('more')} onPress={() => setShowAll((x) => !x)} />}>
              {(showAll ? others : others.slice(0, 1)).map((c) => {
                const p = member(c.memberId);
                return (
                  <Card key={c.memberId} style={{ gap: space(1.5) }}>
                    <Row>
                      <Avatar member={p} size={26} />
                      <H2 style={{ fontSize: 15, flex: 1 }}>{p?.name}</H2>
                    </Row>
                    <Small style={{ color: colors.ink }}>{c.working}</Small>
                    {c.shifts.slice(0, 2).map((s) => (
                      <Small key={s.said} style={{ color: colors.ink }}>
                        “{s.said}” → “{s.instead}”
                      </Small>
                    ))}
                  </Card>
                );
              })}
            </Section>
          ) : null}

          {d.drift.length ? (
            <Section title={t('drift')}>
              {d.drift.map((x) => (
                <Card key={x.title} style={{ gap: space(1) }}>
                  <Row wrap style={{ justifyContent: 'space-between', alignItems: 'flex-start' }}>
                    <TextCol><H2 style={{ fontSize: 15 }}>{x.title}</H2></TextCol>
                    <Pill text={t(`severity.${x.severity}`)} color={SEV[x.severity]} />
                  </Row>
                  <Small style={{ color: colors.ink }}>{x.detail}</Small>
                  {x.memberId ? <Small>{member(x.memberId)?.name}</Small> : null}
                </Card>
              ))}
            </Section>
          ) : null}

          <Section title={t('next')}>
            <Card style={{ gap: space(2) }}>
              {d.nextSteps.map((s, i) => (
                <Row key={s} style={{ alignItems: 'flex-start' }}>
                  <View style={{ width: 22, height: 22, borderRadius: 11, backgroundColor: colors.bridge, alignItems: 'center', justifyContent: 'center' }}>
                    <Small style={{ color: '#fff', fontWeight: '800' }}>{i + 1}</Small>
                  </View>
                  <Body style={{ flex: 1 }}>{s}</Body>
                </Row>
              ))}
            </Card>
            {d.patterns.map((p) => (
              <Small key={p} style={{ color: colors.ink }}>
                • {p}
              </Small>
            ))}
          </Section>

          {busy ? (
            <Card style={{ alignItems: 'center', gap: space(2) }}>
              <ActivityIndicator color={colors.plum} />
              <Small>{t('analyzing')}</Small>
            </Card>
          ) : (
            <Button kind="secondary" icon="refresh" title={t('refresh')} onPress={refresh} />
          )}
        </>
      )}
      {err ? <Small style={{ color: colors.coralDeep }}>{err}</Small> : null}

      {logCrisis ? <CrisisNotice onDismiss={() => setLogCrisis(false)} /> : null}
      <Section title={t('logs.title')} action={<Button small kind="ghost" icon="add" title={t('logs.add')} onPress={() => setLogOpen(true)} />}>
        <Small>{t('logs.why', { name: lovedName })}</Small>
        {convos.slice(0, 6).map((c) => {
          const p = member(c.memberId);
          return (
            <Card key={c.id} style={{ gap: space(1) }}>
              <Row wrap style={{ justifyContent: 'space-between' }}>
                <TextCol>
                  <Small>
                    {p?.name} · {t(`channels.${c.channel}`)} · {fmtDay(c.day)}
                  </Small>
                </TextCol>
                <Pill text={t(`moods.${c.theirMood}`)} color={['receptive', 'remorseful', 'calm'].includes(c.theirMood) ? colors.sage : colors.sunrise} />
              </Row>
              <Small style={{ color: colors.ink }}>{c.summary}</Small>
              {c.helpMentioned ? <Pill text={t('logs.helpMentioned')} color={colors.plum} icon="hand-left" /> : null}
            </Card>
          );
        })}
      </Section>

      <Small>{t('privacy', { name: lovedName })}</Small>
      {state.insightsEnabled ? <Button small kind="ghost" icon="power" title={t('off.turnOff')} onPress={() => setEnabled(false)} /> : null}

      <Sheet visible={logOpen} onClose={() => setLogOpen(false)} title={t('logs.add')}>
        <Label>{t('logs.how')}</Label>
        <Chips options={CHANNELS} value={channel} onChange={setChannel} labels={Object.fromEntries(CHANNELS.map((c) => [c, t(`channels.${c}`)]))} />
        <Label>{t('logs.mood', { name: lovedName })}</Label>
        <Chips options={MOODS} value={mood} onChange={setMood} labels={Object.fromEntries(MOODS.map((m) => [m, t(`moods.${m}`)]))} />
        <Row>
          <View style={{ flex: 1 }}>
            <Body>{t('logs.help')}</Body>
            <Small>{t('logs.helpHint')}</Small>
          </View>
          <Switch value={help} onValueChange={setHelp} accessibilityLabel={t('logs.help')} />
        </Row>
        <Field label={t('logs.what')} value={summary} onChangeText={(v) => setSummary(limitTyped(summary, v, LIMITS.conversationSummary))} multiline placeholder={t('logs.placeholder')} />
        <Button title={t('common:actions.save')} disabled={!summary.trim()} onPress={saveLog} />
      </Sheet>
    </Screen>
  );
}
