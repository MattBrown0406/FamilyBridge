import { Ionicons } from '@expo/vector-icons';
import { callNumber } from '@/components/callNumber';
import { ConsultOffer } from '@/components/ServiceOffers';
import { Stack, router } from 'expo-router';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, Switch, View } from 'react-native';
import { Avatar, Body, Button, Card, Chips, Empty, Field, H2, Intro, Label, Pill, Row, Screen, Section, Sheet, Small } from '@/components/ui';
import { dayKey, fmtDay, relTime } from '@/lib/dates';
import { serverNowMs } from '@/lib/serverClock';
import { uid } from '@/lib/id';
import { memberRelation } from '@/lib/labels';
import { forFamily } from '@/lib/familyGuard';
import { LIMITS, limitTyped } from '@/lib/limits';
import { friendlyError } from '@/lib/errors';
import { InsightsFreeLimit, refreshInsights } from '@/lib/insights';
import { supabase } from '@/lib/supabase';
import { useAiConsent } from '@/components/AiConsent';
import { FreeLeft, PlusUpsell, usePlus } from '@/components/PlusUpsell';
import { useFreeAi } from '@/lib/freeAi';
import { recoveryMember } from '@/lib/scores';
import { useFamily } from '@/store/FamilyStore';
import { colors, space, textColor } from '@/theme';
import type { ConversationLog, InsightData, LovedOneMood, WindowState } from '@/types';

const WINDOW: Record<WindowState, { color: string; icon: 'lock-closed' | 'partly-sunny' | 'sunny'; step: number }> = {
  closed: { color: colors.muted, icon: 'lock-closed', step: 0 },
  opening: { color: colors.sunrise, icon: 'partly-sunny', step: 1 },
  open: { color: colors.sage, icon: 'sunny', step: 2 },
};
const SEV = { low: colors.muted, medium: colors.sunrise, high: colors.coral };
const CHANNELS: readonly ConversationLog['channel'][] = ['in_person', 'phone', 'text', 'other'];
const MOODS: readonly LovedOneMood[] = ['calm', 'receptive', 'remorseful', 'defensive', 'angry', 'intoxicated', 'withdrawn'];

function WindowMeter({ state }: { state: WindowState }) {
  const { t } = useTranslation('insights');
  const w = WINDOW[state];
  return (
    <View style={{ gap: space(2) }}>
      <View style={{ flexDirection: 'row', gap: 6 }}>
        {(['closed', 'opening', 'open'] as const).map((s, i) => (
          <View key={s} style={{ flex: 1, height: 8, borderRadius: 4, backgroundColor: i <= w.step ? WINDOW[state].color : colors.line }} />
        ))}
      </View>
      <Row style={{ justifyContent: 'space-between' }}>
        {(['closed', 'opening', 'open'] as const).map((s) => (
          <Small key={s} style={{ color: s === state ? textColor(w.color) : colors.muted, fontWeight: s === state ? '800' : '400' }}>
            {t(`window.${s}`)}
          </Small>
        ))}
      </Row>
    </View>
  );
}

export default function Insights() {
  const { t } = useTranslation('insights');
  const { state, me, member, mode, update, save, refresh: reload } = useFamily();
  const ai = useAiConsent();
  const plus = usePlus();
  // Free families: one on-demand read a month, so they can see what Insights does.
  const free = useFreeAi('insights', plus);
  const live = mode === 'synced';
  const loved = recoveryMember(state);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [logOpen, setLogOpen] = useState(false);
  // Saving a conversation waits for the store: a refused one keeps the sheet and the text, with the reason.
  const [logSaving, setLogSaving] = useState(false);
  const logSavingNow = useRef(false);
  const [logErr, setLogErr] = useState<string | null>(null);
  // One id for the note being saved, so Save again after a refusal can't add it twice.
  const logId = useRef<string | null>(null);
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

  const latest = state.insights?.[0];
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
    if (live && (free.usedUp || (!plus && free.left === null && (await free.refresh()) === 0))) {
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
      if (m === 'insights_off') {
        // Turned off in the family since this screen read it: say so, and read the family again so the off card shows.
        setErr(t('offNow'));
        void reload().catch(() => {});
        return;
      }
      setErr(m === 'not_enough' ? t('notEnough') : m || t('failed'));
    } finally {
      if (!plus && familyNow.current === fid) void free.refresh();
      setBusy(false);
    }
  };

  const saveLog = async () => {
    if (logSavingNow.current) return;
    const x: ConversationLog = { id: (logId.current ??= uid()), memberId: me.id, day: dayKey(), channel, theirMood: mood, helpMentioned: help, summary: summary.trim(), source: 'manual' };
    logSavingNow.current = true;
    setLogSaving(true);
    setLogErr(null);
    const refused = await save((s) => {
      const list = s.conversations ?? [];
      return { ...s, conversations: list.some((c) => c.id === x.id) ? list.map((c) => (c.id === x.id ? x : c)) : [x, ...list] };
    });
    logSavingNow.current = false;
    setLogSaving(false);
    if (refused) {
      setLogErr(friendlyError(refused));
      return;
    }
    logId.current = null;
    setLogOpen(false);
    // A mention of help can mean a window is opening: with Plus, re-read the family's situation right away. (A free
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
  const iAmTop = d?.messengers[0]?.memberId === me.id;

  return (
    <Screen>
      <Stack.Screen options={{ title: t('title') }} />
      <Intro icon="sparkles" color={colors.plum}>
        {t('intro', { name: lovedName })}
      </Intro>
      {live && !plus ? (free.usedUp ? <PlusUpsell feature="insights" usedUp={free.hadFree} /> : <FreeLeft kind="insights" left={free.left} />) : null}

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
            <Row style={{ justifyContent: 'space-between' }}>
              <Label>{t('updated', { when: latest ? relTime(latest.createdAt, new Date(serverNowMs())) : '' })}</Label>
              <Pill text={t(`stage.${d.stage}`)} color={colors.plum} />
            </Row>
            <H2>{d.headline}</H2>
          </Card>

          <Section title={t('window.title', { name: lovedName })}>
            <Card style={{ gap: space(3) }}>
              <Row>
                <Ionicons name={WINDOW[d.window.state].icon} size={24} color={WINDOW[d.window.state].color} />
                <View style={{ flex: 1 }}>
                  <H2 style={{ color: textColor(WINDOW[d.window.state].color) }}>{t(`window.headline.${d.window.state}`)}</H2>
                  <Small>{t('window.confidence', { level: t(`confidence.${d.window.confidence}`) })}</Small>
                </View>
              </Row>
              <WindowMeter state={d.window.state} />
              <Body>{d.window.why}</Body>
              {d.window.signals.map((s) => (
                <View key={s.quote} style={{ borderLeftWidth: 3, borderLeftColor: WINDOW[d.window.state].color, paddingLeft: space(3), gap: 2 }}>
                  <Body style={{ fontStyle: 'italic' }}>“{s.quote}”</Body>
                  <Small>{s.source}</Small>
                  <Small style={{ color: colors.ink }}>{s.meaning}</Small>
                </View>
              ))}
              {d.window.state !== 'closed' ? (
                <Card tint={`${WINDOW[d.window.state].color}18`} style={{ gap: space(1.5) }}>
                  <Label>{t('window.move')}</Label>
                  <Body>{d.window.move}</Body>
                  <Row>
                    <Ionicons name="time" size={15} color={colors.muted} />
                    <Small style={{ flex: 1 }}>{d.window.timing}</Small>
                  </Row>
                  <Button small kind="secondary" icon="chatbubbles" title={t('window.practice')} onPress={() => router.push({ pathname: '/tools/rehearse', params: { topic: d.window.move } })} />
                </Card>
              ) : (
                <Small style={{ color: colors.ink }}>{d.window.move}</Small>
              )}
            </Card>
            <ConsultOffer window={d.window.state} />
          </Section>

          {d.messengers.length ? (
            <Section title={t('messengers.title', { name: lovedName })}>
              {iAmTop ? <Pill text={t('messengers.you')} color={colors.sage} icon="star" /> : null}
              {d.messengers.map((m, i) => {
                const p = member(m.memberId);
                return (
                  <Card key={m.memberId} style={{ gap: space(1.5) }}>
                    <Row>
                      <Avatar member={p} />
                      <View style={{ flex: 1 }}>
                        <H2 style={{ fontSize: 15 }}>
                          {i + 1}. {p?.name}
                          {m.memberId === me.id ? ` ${t('you')}` : ''}
                        </H2>
                        <Small>{p ? memberRelation(p, t) : null}</Small>
                      </View>
                    </Row>
                    <Small style={{ color: colors.ink }}>{m.why}</Small>
                  </Card>
                );
              })}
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
                  <Row style={{ justifyContent: 'space-between', alignItems: 'flex-start' }}>
                    <H2 style={{ fontSize: 15, flex: 1 }}>{x.title}</H2>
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

      <Section title={t('logs.title')} action={<Button small kind="ghost" icon="add" title={t('logs.add')} onPress={() => setLogOpen(true)} />}>
        <Small>{t('logs.why', { name: lovedName })}</Small>
        {convos.slice(0, 6).map((c) => {
          const p = member(c.memberId);
          return (
            <Card key={c.id} style={{ gap: space(1) }}>
              <Row style={{ justifyContent: 'space-between' }}>
                <Small>
                  {p?.name} · {t(`channels.${c.channel}`)} · {fmtDay(c.day)}
                </Small>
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

      <Sheet visible={logOpen} onClose={() => { setLogOpen(false); setLogErr(null); }} title={t('logs.add')}>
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
        {logErr ? <Small style={{ color: colors.coralDeep }}>{logErr}</Small> : null}
        <Button title={logSaving ? t('common:actions.oneMoment') : t('common:actions.save')} disabled={!summary.trim() || logSaving} onPress={saveLog} />
      </Sheet>
    </Screen>
  );
}
