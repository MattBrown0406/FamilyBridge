import { Ionicons } from '@expo/vector-icons';
import { Stack, router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, Pressable, Text, TextInput, View } from 'react-native';
import { SCOPE_ICON } from '@/components/care/ScopeToggles';
import { Segmented } from '@/components/care/Segmented';
import { StatusPill } from '@/components/care/StatusPill';
import { TaskList } from '@/components/care/TaskList';
import { InviteToPractice } from '@/components/pro/InviteToPractice';
import { ProChat } from '@/components/pro/ProChat';
import { ProInsights } from '@/components/pro/ProInsights';
import { ProJourney } from '@/components/pro/ProJourney';
import { ProTests } from '@/components/pro/ProTests';
import { Thread } from '@/components/care/Thread';
import { ConfirmButton } from '@/components/ConfirmButton';
import { DateTimeField } from '@/components/DateTimeField';
import { Avatar, Body, Button, Card, Chips, Field, H2, Intro, Label, Pill, Progress, Row, Screen, Section, Small } from '@/components/ui';
import { addDays, dayKey, fmtDay, fmtWhen, isThisMonth, money, parseDay, relTime } from '@/lib/dates';
import { serverNowMs } from '@/lib/serverClock';
import { moneyEventAt } from '@/lib/financeRules';
import { uid } from '@/lib/id';
import { apptName } from '@/lib/labels';
import { answeringMembers, apptAttendance, boundaryAlignment, familyMembers, medAdherence, meetingsThisWeek, pct } from '@/lib/scores';
import { medianReplyHours } from '@/lib/signals';
import { fileShown } from '@/lib/shownFile';
import { GuidanceCard } from '@/components/pro/GuidanceCard';
import { ProErrorBanner } from '@/components/pro/ProErrorBanner';
import { usePro } from '@/store/ProStore';
import { TogetherSummary } from '@/components/pro/TogetherSummary';
import { useCaseload, type CaseRow } from '@/store/useCaseload';
import { colors, radius, space } from '@/theme';
import { SCOPES, type CareSession, type Scope } from '@/types';
import { signalText } from '@/components/care/signalText';

const TABS = ['overview', 'chat', 'insights', 'journey', 'tests', 'plan', 'tasks', 'messages', 'notes', 'sessions'] as const;
type Tab = (typeof TABS)[number];
const isTab = (x: unknown): x is Tab => typeof x === 'string' && (TABS as readonly string[]).includes(x);
const DUE = ['none', 'today', 'tomorrow', 'in3', 'week'] as const;
const DUE_OFFSET: Record<(typeof DUE)[number], number | null> = { none: null, today: 0, tomorrow: 1, in3: 3, week: 7 };
/** Suggested default: tomorrow at 7 PM. */
const defaultSessionTime = () => {
  const d = addDays(new Date(), 1);
  d.setHours(19, 0, 0, 0);
  return d;
};

export default function FamilyFile() {
  const { t } = useTranslation('pro');
  const { id, tab: initialTab } = useLocalSearchParams<{ id: string; tab?: string }>();
  const { pro, update, staffName, logView, loading, error } = usePro();
  const { rows } = useCaseload();
  const row = rows.find((r) => r.c.link.familyId === id);
  // An unknown ?tab= (an old or mistyped link) opens the overview rather than a blank file.
  const [tab, setTab] = useState<Tab>(isTab(initialTab) ? initialTab : 'overview');
  // Which family's file is in front (complete care leaves for the caseload only if it still is).
  useFocusEffect(useCallback(() => (id ? fileShown(id) : undefined), [id]));

  useEffect(() => {
    if (row && isTab(tab) && tab !== 'notes') logView(row.c.link.familyId, `viewed_${tab}`);
  }, [row?.c.link.familyId, tab]); // eslint-disable-line react-hooks/exhaustive-deps

  // The caseload's read is still running, or the first one failed (offline): say that, not "isn't connected".
  if (!row && (loading || (!pro && error))) {
    return (
      <Screen>
        <Stack.Screen options={{ title: t('file') }} />
        {loading ? <ActivityIndicator color={colors.bridge} style={{ marginTop: space(6) }} /> : <Small>{error}</Small>}
      </Screen>
    );
  }
  if (!pro || !row) {
    return (
      <Screen>
        <Stack.Screen options={{ title: t('file') }} />
        <Intro icon="unlink">{t('notLinked')}</Intro>
        {/* Opened from a link or a refresh on the web there is nothing to go back to: the caseload instead. */}
        <Button kind="secondary" icon="arrow-back" title={t('notLinkedBack')} onPress={() => (router.canGoBack() ? router.back() : router.replace('/pro'))} />
      </Screen>
    );
  }
  const f = row.c.family;
  const link = row.c.link;
  const people = familyMembers(f);
  const memberName = (mid?: string) => f.members.find((m) => m.id === mid)?.name ?? '';

  return (
    <Screen>
      <ProErrorBanner />
      <Stack.Screen options={{ title: t('file') }} />
      <Card style={{ gap: space(3) }}>
        <Row style={{ justifyContent: 'space-between', alignItems: 'flex-start' }}>
          <View style={{ flex: 1, gap: 2 }}>
            <H2 style={{ fontSize: 19 }}>{f.familyName}</H2>
            <Small>{!row.lovedOne ? t('noLovedOne') : row.daysSober === null ? row.lovedOne.name : t('lovedOneDays', { name: row.lovedOne.name, count: row.daysSober })}</Small>
            <Small>{t('leadLine', { name: staffName(link.leadStaffId) || t('unassigned') })}</Small>
          </View>
          <StatusPill status={row.status} />
        </Row>
        <View style={{ gap: 6 }}>
          <Label>{t('sharing')}</Label>
          <Row style={{ flexWrap: 'wrap', gap: 6 }}>
            {SCOPES.map((s) => (
              <Pill key={s} text={t(`scopeShort.${s}`)} icon={link.scopes[s] ? SCOPE_ICON[s] : 'lock-closed'} color={link.scopes[s] ? colors.bridge : colors.muted} />
            ))}
          </Row>
        </View>
      </Card>

      <InviteToPractice row={row} />

      <Segmented
        options={TABS}
        value={tab}
        onChange={setTab}
        labels={Object.fromEntries(TABS.map((x) => [x, t(`fileTabs.${x}`)])) as Record<Tab, string>}
        badges={{ messages: row.awaitingSince ? 1 : 0, tasks: row.overdue, insights: row.signals.some((x) => x.key === 'windowOpen') ? 1 : 0, tests: row.signals.filter((x) => x.key === 'positiveTest' || x.key === 'testMissed').length }}
      />

      {tab === 'overview' ? <Overview row={row} /> : null}
      {tab === 'chat' ? <ProChat row={row} /> : null}
      {tab === 'insights' ? <ProInsights row={row} /> : null}
      {tab === 'journey' ? <ProJourney row={row} /> : null}
      {tab === 'tests' ? <ProTests row={row} /> : null}
      {tab === 'plan' ? <Plan row={row} /> : null}
      {tab === 'tasks' ? <Tasks row={row} /> : null}
      {tab === 'messages' ? (
        <View style={{ gap: space(3) }}>
          <Small>{(() => { const h = medianReplyHours(row.messages); return h === null ? t('replyNone') : t('replyStat', { hours: Math.max(1, Math.round(h)) }); })()}</Small>
          <Thread
            messages={row.messages}
            mineIs="pro"
            nameOf={(m) => (m.senderStaffId ? (m.senderStaffId === pro.meId ? t('common:you') : staffName(m.senderStaffId)) : memberName(m.senderMemberId))}
            onSend={async (text) => ((await update((s) => ({ ...s, messages: [...s.messages, { id: uid(), familyId: link.familyId, orgId: s.org.id, senderStaffId: s.meId, text, at: new Date(serverNowMs()).toISOString() }] }))) === 'refused' ? { refused: true } : null)}
            placeholder={t('messagePlaceholder', { family: f.familyName })}
            empty={t('noMessages')}
          />
        </View>
      ) : null}
      {tab === 'notes' ? <Notes familyId={link.familyId} /> : null}
      {tab === 'sessions' ? <Sessions familyId={link.familyId} sessions={row.sessions} /> : null}
    </Screen>
  );
}

function Overview({ row: r }: { row: CaseRow }) {
  const { t, i18n } = useTranslation('pro');
  const { pro, update, staffName } = usePro();
  const f = r.c.family;
  const people = familyMembers(f);
  const memberName = (mid?: string) => f.members.find((m) => m.id === mid)?.name ?? '';
  const s = r.c.link.scopes;
  const lo = r.lovedOne;
  // Meetings and medication are scored only for a person in recovery still in the family ('—' once they've left).
  const loActive = lo && !lo.left ? lo : undefined;
  const recentCheckins = f.checkIns.filter((c) => lo && c.memberId === lo.id).sort((a, b) => b.day.localeCompare(a.day)).slice(0, 7);
  const moodAvg = recentCheckins.length ? recentCheckins.reduce((n, c) => n + c.mood, 0) / recentCheckins.length : null;
  const cravingPeak = recentCheckins.length ? Math.max(...recentCheckins.map((c) => c.craving ?? 0)) : null;
  const spent = f.financeRequests.filter((x) => x.status === 'approved' && isThisMonth(x.decidedAt ?? x.createdAt)).reduce((n, x) => n + x.amount, 0);
  const tiles: { key: string; scope: Scope; value: string; bar?: number | null }[] = [
    { key: 'meetings', scope: 'meetings', value: loActive ? `${meetingsThisWeek(f, loActive.id)}/${f.meetingGoals[loActive.id] ?? 0}` : '—', bar: loActive && f.meetingGoals[loActive.id] ? meetingsThisWeek(f, loActive.id) / f.meetingGoals[loActive.id] : null },
    { key: 'appts', scope: 'appointments', value: pct(apptAttendance(f)), bar: apptAttendance(f) },
    { key: 'meds', scope: 'meds', value: loActive ? pct(medAdherence(f, loActive.id)) : '—', bar: loActive ? medAdherence(f, loActive.id) : null },
    { key: 'align', scope: 'plan', value: pct(boundaryAlignment(f)), bar: boundaryAlignment(f) },
    { key: 'mood', scope: 'checkins', value: moodAvg === null ? '—' : `${new Intl.NumberFormat(i18n?.language, { minimumFractionDigits: 1, maximumFractionDigits: 1 }).format(moodAvg)}/5`, bar: moodAvg === null ? null : moodAvg / 5 },
    { key: 'craving', scope: 'checkins', value: cravingPeak === null ? '—' : `${cravingPeak}/10`, bar: cravingPeak === null ? null : cravingPeak / 10 },
    { key: 'money', scope: 'money', value: money(spent), bar: f.financeRules.monthlyCap ? spent / f.financeRules.monthlyCap : null },
  ];

  const activity = useMemo(() => {
    const since = addDays(new Date(), -14).getTime();
    // Date-only events get a time on that local day (not a fixed UTC hour, which shifts the day in some time zones).
    const onDay = (day: string, hour: number) => {
      const d = parseDay(day);
      d.setHours(hour, 0, 0, 0);
      return d.toISOString();
    };
    const items: { at: string; icon: React.ComponentProps<typeof Ionicons>['name']; color: string; text: string }[] = [];
    if (s.meetings) f.meetings.forEach((m) => items.push({ at: onDay(m.date, 20), icon: 'people', color: colors.bridge, text: t('act.meeting', { name: memberName(m.memberId), type: t(`meetings:types.${m.type}`, { defaultValue: m.type }) }) }));
    if (s.appointments) f.appointments.filter((a) => a.status !== 'upcoming').forEach((a) => items.push({ at: a.at, icon: 'calendar', color: a.status === 'missed' ? colors.coral : colors.sage, text: t(`act.appt_${a.status}`, { name: memberName(a.memberId), title: apptName(a, t) }) }));
    if (s.money) f.financeRequests.forEach((x) => items.push({ at: moneyEventAt(x), icon: 'wallet', color: x.payTo === 'cash' ? colors.coral : colors.sage, text: t(`act.money_${x.status}`, { name: memberName(x.requesterId), amount: money(x.amount), purpose: x.purpose }) }));
    if (s.plan) {
      f.wins.forEach((w) => items.push({ at: w.at, icon: 'trophy', color: colors.sunrise, text: t('act.win', { name: memberName(w.memberId), text: w.text }) }));
      f.boundaries.forEach((b) => b.log.forEach((l) => items.push({ at: onDay(l.day, 18), icon: l.held ? 'shield-checkmark' : 'shield-outline', color: l.held ? colors.sage : colors.coral, text: t(l.held ? 'act.held' : 'act.notHeld', { rule: b.ifText }) })));
    }
    if (s.checkins) f.checkIns.forEach((c) => items.push({ at: onDay(c.day, 21), icon: 'heart', color: (c.craving ?? 0) >= 7 ? colors.coral : colors.plum, text: c.craving === undefined ? t('act.checkinMood', { name: memberName(c.memberId), mood: c.mood }) : t('act.checkin', { name: memberName(c.memberId), mood: c.mood, craving: c.craving }) }));
    r.tasks.filter((x) => x.doneAt).forEach((x) => items.push({ at: x.doneAt!, icon: 'checkbox', color: colors.sage, text: t('act.task', { name: memberName(x.doneByMemberId), title: x.title }) }));
    return items.filter((i) => new Date(i.at).getTime() >= since).sort((a, b) => b.at.localeCompare(a.at)).slice(0, 14);
  }, [r, t]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <View style={{ gap: space(4) }}>
      <Card style={{ gap: space(2.5) }}>
        <H2 style={{ fontSize: 15 }}>{t('attentionTitle')}</H2>
        {r.signals.length === 0 ? <Small>{t('onTrackLine')}</Small> : null}
        {r.signals.map((x) => (
          <Row key={x.key} style={{ alignItems: 'flex-start' }}>
            <Ionicons name={x.level === 'high' ? 'alert-circle' : x.level === 'medium' ? 'eye' : 'sparkles'} size={17} color={x.level === 'high' ? colors.coral : x.level === 'medium' ? colors.sunrise : colors.sage} />
            <Body style={{ flex: 1 }}>{signalText(t, x)}</Body>
          </Row>
        ))}
      </Card>

      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: space(2.5) }}>
        {tiles.map((tile) => {
          const shared = s[tile.scope];
          return (
            <View key={tile.key} style={{ flexGrow: 1, flexBasis: '30%', minWidth: 104, backgroundColor: colors.card, borderRadius: radius.md, borderWidth: 1, borderColor: colors.line, padding: space(3), gap: 4 }}>
              <Small style={{ fontSize: 11, fontWeight: '700' }}>{t(`metrics.${tile.key}`)}</Small>
              {shared ? (
                <>
                  <Text style={{ fontSize: 20, fontWeight: '800', color: colors.ink, fontVariant: ['tabular-nums'] }}>{tile.value}</Text>
                  {tile.bar !== null && tile.bar !== undefined ? <Progress value={tile.bar} height={5} color={tile.key === 'craving' && (tile.bar ?? 0) >= 0.7 ? colors.coral : colors.bridge} /> : null}
                </>
              ) : (
                <Row style={{ gap: 4 }}>
                  <Ionicons name="lock-closed" size={13} color={colors.muted} />
                  <Small>{t('notShared')}</Small>
                </Row>
              )}
            </View>
          );
        })}
      </View>

      <Card tint={colors.plumSoft} style={{ gap: space(2.5) }}>
        <Row>
          <Ionicons name="sparkles" size={18} color={colors.plum} />
          <H2 style={{ fontSize: 15, flex: 1 }}>{t('aiTitle')}</H2>
        </Row>
        <Row style={{ flexWrap: 'wrap', gap: 8 }}>
          {(['summary', 'draft_message', 'next_steps', 'session_prep', 'handoff'] as const).map((task) => (
            <Button key={task} small kind="secondary" title={t(`aiTasks.${task}`)} onPress={() => router.push({ pathname: '/pro/assistant', params: { family: r.c.link.familyId, task } })} />
          ))}
        </Row>
      </Card>

      <Section title={t('activityTitle')}>
        {activity.length === 0 ? <Small>{t('activityNone')}</Small> : null}
        {activity.map((a, i) => (
          <Row key={i} style={{ alignItems: 'flex-start' }}>
            <View style={{ width: 28, height: 28, borderRadius: 14, backgroundColor: `${a.color}1C`, alignItems: 'center', justifyContent: 'center' }}>
              <Ionicons name={a.icon} size={14} color={a.color} />
            </View>
            <View style={{ flex: 1 }}>
              <Small style={{ color: colors.ink }}>{a.text}</Small>
              <Small style={{ fontSize: 11 }}>{fmtDay(dayKey(new Date(a.at)))}</Small>
            </View>
          </Row>
        ))}
      </Section>
    </View>
  );
}

function Plan({ row: r }: { row: CaseRow }) {
  const { t } = useTranslation('pro');
  const { pro, update, staffName } = usePro();
  const f = r.c.family;
  // Only members who can answer for themselves agree to a boundary (as boundaries.tsx and boundaryAlignment count).
  const people = answeringMembers(f);
  const memberName = (mid?: string) => f.members.find((m) => m.id === mid)?.name ?? '';
  const staff = pro!.staff.filter((x) => x.status === 'active');
  const setLink = (patch: Partial<typeof r.c.link>) =>
    update((s) => ({ ...s, cases: s.cases.map((c) => (c.link.id === r.c.link.id ? { ...c, link: { ...c.link, ...patch } } : c)) }));
  return (
    <View style={{ gap: space(4) }}>
      <GuidanceCard key={r.c.link.id} guidance={r.c.link.guidance} save={(guidance) => setLink({ guidance })} />

      <Card style={{ gap: space(2) }}>
        <Label>{t('leadTitle')}</Label>
        <Chips options={staff.map((x) => x.id)} value={r.c.link.leadStaffId ?? ''} onChange={(v) => setLink({ leadStaffId: v })} labels={Object.fromEntries(staff.map((x) => [x.id, x.name]))} />
      </Card>

      {!r.c.link.scopes.plan ? (
        <Intro icon="lock-closed">{t('planNotShared')}</Intro>
      ) : (
        <>
          <TogetherSummary family={f} />
          <Section title={t('boundariesTitle', { count: f.boundaries.length })}>
            {f.boundaries.map((b) => {
              const agree = people.filter((p) => b.agreements[p.id] === 'agree').length;
              const held = b.log.filter((l) => l.held).length;
              return (
                <Card key={b.id} style={{ gap: 6 }}>
                  <Body>
                    <Text style={{ fontWeight: '800', color: colors.plumDeep }}>{t('if')} </Text>
                    {b.ifText}, <Text style={{ fontWeight: '800', color: colors.plumDeep }}>{t('then')} </Text>
                    {b.thenText}.
                  </Body>
                  <Row style={{ flexWrap: 'wrap', gap: 6 }}>
                    <Pill text={t('agreeCount', { agree, total: people.length })} color={agree === people.length ? colors.sage : colors.sunrise} icon="people" />
                    {b.log.length ? <Pill text={t('heldCount', { held, total: b.log.length })} color={held === b.log.length ? colors.sage : colors.coral} icon="shield-checkmark" /> : null}
                  </Row>
                </Card>
              );
            })}
          </Section>
          <Section title={t('goalsTitle')}>
            {f.goals.map((g) => {
              const done = g.steps.filter((x) => x.done).length;
              return (
                <Card key={g.id} style={{ gap: 6 }}>
                  <Row style={{ justifyContent: 'space-between' }}>
                    <Body style={{ fontWeight: '700', flex: 1 }}>{g.title}</Body>
                    <Small>{g.ownerId === 'family' ? t('wholeFamily') : memberName(g.ownerId)}</Small>
                  </Row>
                  <Progress value={g.steps.length ? done / g.steps.length : 0} color={colors.sunrise} />
                </Card>
              );
            })}
          </Section>
          <Section title={t('relapseTitle')}>
            <Card style={{ gap: 4 }}>
              {f.relapsePlan.warningSigns.length === 0 ? <Small>{t('relapseNone')}</Small> : null}
              {f.relapsePlan.warningSigns.map((w) => (
                <Small key={w} style={{ color: colors.ink }}>
                  • {w}
                </Small>
              ))}
            </Card>
          </Section>
        </>
      )}
    </View>
  );
}

/** A write that waits for the practice's store: busy meanwhile, and `failed` when refused (it was rolled back). */
function useAwaitedWrite() {
  const { update } = usePro();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  const run = async (fn: Parameters<typeof update>[0]) => {
    if (busy) return false;
    setBusy(true);
    setFailed(false);
    const out = await update(fn);
    setBusy(false);
    if (out === 'refused') setFailed(true);
    return out !== 'refused';
  };
  return { busy, failed, run, clear: () => setFailed(false) };
}

function Tasks({ row: r }: { row: CaseRow }) {
  const { t } = useTranslation('pro');
  const { pro, update, staffName } = usePro();
  const f = r.c.family;
  const people = familyMembers(f);
  const memberName = (mid?: string) => f.members.find((m) => m.id === mid)?.name ?? '';
  const ppl = people;
  const nameOf = memberName;
  const [title, setTitle] = useState('');
  const [picked, setWho] = useState<string>('family');
  // A member removed since they were picked is no longer a choice: back to the whole family, so Assign isn't refused.
  const who = picked === 'family' || ppl.some((p) => p.id === picked) ? picked : 'family';
  const [due, setDue] = useState<(typeof DUE)[number]>('in3');
  const write = useAwaitedWrite();
  const add = async () => {
    if (!title.trim()) return;
    const off = DUE_OFFSET[due];
    const typed = title;
    const ok = await write.run((s) => ({
      ...s,
      tasks: [...s.tasks, { id: uid(), familyId: r.c.link.familyId, orgId: s.org.id, assignedMemberId: who === 'family' ? undefined : who, title: typed.trim(), dueDay: off === null ? undefined : dayKey(addDays(new Date(), off)), createdByStaffId: s.meId, createdAt: new Date().toISOString() }],
    }));
    // Cleared only once it's saved, and only if nothing new was typed meanwhile.
    if (ok) setTitle((v) => (v === typed ? '' : v));
  };
  return (
    <View style={{ gap: space(4) }}>
      <Card style={{ gap: space(3) }}>
        <Field label={t('newTask')} value={title} onChangeText={(v) => { setTitle(v); write.clear(); }} placeholder={t('taskPlaceholder')} />
        <Label>{t('assignTo')}</Label>
        <Chips options={['family', ...ppl.map((p) => p.id)]} value={who} onChange={setWho} labels={{ family: t('wholeFamily'), ...Object.fromEntries(ppl.map((p) => [p.id, p.name])) }} />
        <Label>{t('dueLabel')}</Label>
        <Chips options={DUE} value={due} onChange={setDue} labels={Object.fromEntries(DUE.map((d) => [d, t(`dueOptions.${d}`)])) as Record<(typeof DUE)[number], string>} />
        {write.failed ? <Small style={{ color: colors.coralDeep }}>{t('notSaved')}</Small> : null}
        <Button title={write.busy ? t('common:actions.oneMoment') : t('assign')} icon="add" disabled={!title.trim() || write.busy} onPress={add} />
      </Card>
      <TaskList
        tasks={r.tasks}
        assigneeName={(x) => (x.assignedMemberId ? nameOf(x.assignedMemberId) : t('wholeFamily'))}
        doneByName={(x) => nameOf(x.doneByMemberId)}
        canToggle={() => false}
        onToggle={() => {}}
        onDelete={(x) => update((s) => ({ ...s, tasks: s.tasks.filter((k) => k.id !== x.id) }))}
        empty={t('noTasks')}
      />
      <Small>{t('tasksAccountability')}</Small>
    </View>
  );
}

function Notes({ familyId }: { familyId: string }) {
  const { t } = useTranslation('pro');
  const { pro, me, update, staffName } = usePro();
  const [body, setBody] = useState('');
  const [confirmNote, setConfirmNote] = useState<string | null>(null);
  const write = useAwaitedWrite();
  const notes = pro!.notes.filter((n) => n.familyId === familyId).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return (
    <View style={{ gap: space(3) }}>
      <Intro icon="lock-closed" color={colors.muted}>
        {t('notesPrivate')}
      </Intro>
      <Card style={{ gap: space(2) }}>
        <TextInput value={body} onChangeText={(v) => { setBody(v); write.clear(); }} multiline placeholder={t('notePlaceholder')} placeholderTextColor="#9AA5B1" style={{ minHeight: 80, fontSize: 15, color: colors.ink, textAlignVertical: 'top' }} />
        {write.failed ? <Small style={{ color: colors.coralDeep }}>{t('notSaved')}</Small> : null}
        <Button small title={write.busy ? t('common:actions.oneMoment') : t('addNote')} disabled={!body.trim() || write.busy} onPress={async () => {
          const typed = body;
          const ok = await write.run((s) => ({ ...s, notes: [{ id: uid(), familyId, orgId: s.org.id, authorStaffId: s.meId, body: typed.trim(), createdAt: new Date(serverNowMs()).toISOString() }, ...s.notes] }));
          if (ok) setBody((v) => (v === typed ? '' : v));
        }} />
      </Card>
      {notes.map((n) => (
        <Card key={n.id} style={{ gap: 4 }}>
          <Body>{n.body}</Body>
          <Row style={{ justifyContent: 'space-between' }}>
            <Small>
              {/* A note by a team member removed since keeps a name: they're a former team member. */}
              {staffName(n.authorStaffId) || t('common:formerStaff')} · {relTime(n.createdAt, new Date(serverNowMs()))}
            </Small>
            {/* Your own notes, and (for an owner) notes whose author has been removed, as the notes_delete policy allows. */}
            {n.authorStaffId === pro!.meId || (me?.role === 'owner' && !n.authorStaffId) ? (
              confirmNote === n.id ? (
                <Pressable accessibilityRole="button" accessibilityLabel={t('common:actions.confirmDelete')} hitSlop={12} onPress={() => { setConfirmNote(null); update((s) => ({ ...s, notes: s.notes.filter((x) => x.id !== n.id) })); }}>
                  <Text style={{ color: colors.coralDeep, fontWeight: '800' }}>{t('common:actions.confirmDelete')}</Text>
                </Pressable>
              ) : (
                <Pressable accessibilityRole="button" accessibilityLabel={t('common:actions.delete')} hitSlop={12} onPress={() => setConfirmNote(n.id)}>
                  <Ionicons name="trash-outline" size={16} color={colors.muted} />
                </Pressable>
              )
            ) : null}
          </Row>
        </Card>
      ))}
    </View>
  );
}

function Sessions({ familyId, sessions }: { familyId: string; sessions: CareSession[] }) {
  const { t } = useTranslation('pro');
  const { update, staffName } = usePro();
  const [when, setWhen] = useState<Date>(defaultSessionTime);
  const [recapFor, setRecapFor] = useState<string | null>(null);
  const [recap, setRecapState] = useState('');
  // What the box holds right now (not as of the last render), for closing only when the sent text is still there.
  const recapNow = useRef('');
  const setRecap = (v: string) => { recapNow.current = v; setRecapState(v); };
  const recapWrite = useAwaitedWrite();
  // A recap opens with no old "not saved" line from another session's recap.
  const openRecap = (sid: string) => { setRecapFor(sid); setRecap(''); recapWrite.clear(); };
  // The session being recapped was removed on another device: its card is gone, so the typed recap is kept here.
  const recapGone = recapFor !== null && !sessions.some((x) => x.id === recapFor);
  const now = Date.now();
  const inPast = when.getTime() <= now;
  const setSession = (sid: string, patch: Partial<CareSession>) => update((s) => ({ ...s, sessions: s.sessions.map((x) => (x.id === sid ? { ...x, ...patch } : x)) }));
  const schedule = () => {
    if (inPast) return;
    update((s) => ({ ...s, sessions: [...s.sessions, { id: uid(), familyId, orgId: s.org.id, staffId: s.meId, at: when.toISOString(), kind: 'family_session', status: 'upcoming' }] }));
    setWhen(defaultSessionTime());
  };
  return (
    <View style={{ gap: space(3) }}>
      {recapGone ? (
        <Card style={{ gap: 6 }}>
          <Small style={{ color: colors.coralDeep }}>{t('common:errors.changedElsewhere')}</Small>
          {recap.trim() ? <Field value={recap} onChangeText={setRecap} multiline /> : null}
          <Button small kind="secondary" title={t('common:actions.close')} onPress={() => { setRecapFor(null); setRecap(''); }} />
        </Card>
      ) : null}
      <Card style={{ gap: space(2.5) }}>
        <Label>{t('scheduleTitle')}</Label>
        <DateTimeField value={when} onChange={setWhen} minimumDate={new Date()} label={t('scheduleTitle')} />
        {inPast ? <Small style={{ color: colors.coralDeep }}>{t('sessionInPast')}</Small> : null}
        <Button small icon="calendar" title={t('scheduleAt', { when: fmtWhen(when.toISOString()) })} disabled={inPast} onPress={schedule} />
      </Card>
      {[...sessions].reverse().map((s) => {
        const past = new Date(s.at).getTime() < now;
        return (
          <Card key={s.id} style={{ gap: 6 }}>
            <Row style={{ justifyContent: 'space-between' }}>
              <Body style={{ fontWeight: '700' }}>{fmtWhen(s.at)}</Body>
              <Pill text={t(`sessionStatus.${s.status}`)} color={s.status === 'attended' ? colors.sage : s.status === 'missed' ? colors.coral : colors.bridge} />
            </Row>
            <Small>{staffName(s.staffId) || t('common:formerStaff')}</Small>
            {s.summary ? <Body style={{ color: colors.muted }}>{s.summary}</Body> : null}
            {s.status === 'upcoming' && past ? (
              <Row style={{ flexWrap: 'wrap', gap: 8 }}>
                <Button small kind="success" title={t('markAttended')} onPress={() => { setSession(s.id, { status: 'attended' }); openRecap(s.id); }} />
                <Button small kind="danger" title={t('markMissed')} onPress={() => setSession(s.id, { status: 'missed' })} />
              </Row>
            ) : null}
            {s.status === 'upcoming' && !past ? <ConfirmButton title={t('cancelSession')} message={t('cancelSessionConfirm', { when: fmtWhen(s.at) })} dismissTitle={t('keepSession')} onConfirm={() => setSession(s.id, { status: 'cancelled' })} /> : null}
            {s.status === 'attended' && !s.summary && recapFor !== s.id ? <Button small kind="secondary" icon="create" title={t('addRecap')} onPress={() => openRecap(s.id)} /> : null}
            {recapFor === s.id ? (
              <View style={{ gap: 6 }}>
                <Field value={recap} onChangeText={(v) => { setRecap(v); recapWrite.clear(); }} multiline placeholder={t('recapPlaceholder')} />
                <Small>{t('recapShared')}</Small>
                {recapWrite.failed ? <Small style={{ color: colors.coralDeep }}>{t('notSaved')}</Small> : null}
                <Button small title={recapWrite.busy ? t('common:actions.oneMoment') : t('common:actions.save')} disabled={!recap.trim() || recapWrite.busy} onPress={async () => {
                  const sid = s.id;
                  const sent = recap;
                  let found = false;
                  const ok = await recapWrite.run((st) => {
                    found = st.sessions.some((x) => x.id === sid);
                    return found ? { ...st, sessions: st.sessions.map((x) => (x.id === sid ? { ...x, summary: sent.trim() } : x)) } : st;
                  });
                  // Closed only once saved into a session that's still there, and only if this recap is still the one
                  // open with the text that was sent. A session removed elsewhere keeps the recap, with the message above.
                  if (ok && found) {
                    setRecapFor((cur) => (cur === sid && recapNow.current === sent ? null : cur));
                  }
                }} />
              </View>
            ) : null}
          </Card>
        );
      })}
    </View>
  );
}
