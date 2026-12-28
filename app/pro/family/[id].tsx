import { Preparation } from '@/components/care/Preparation';
import { PlanReview } from '@/components/care/FamilyPlan';
import { ReferralFitDraft } from '@/components/pro/ReferralFitDraft';
import { CalendarInvite } from '@/components/partners/CalendarInvite';
import { useFeature } from '@/lib/featureSwitches';
import { Ionicons } from '@expo/vector-icons';
import { Stack, router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useMemo, useState, useRef, type Dispatch, type SetStateAction } from 'react';
import { useTabDrafts, type Draft } from '@/lib/tabDrafts';
import { useUnsavedGuard } from '@/components/unsavedChanges';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, AppState, Pressable, Text, TextInput, View } from 'react-native';
import { SCOPE_ICON } from '@/components/care/ScopeToggles';
import { Segmented } from '@/components/care/Segmented';
import { StatusPill } from '@/components/care/StatusPill';
import { TaskList } from '@/components/care/TaskList';
import { InviteToPractice } from '@/components/pro/InviteToPractice';
import { replyAudience, type ReplyAudience } from '@/lib/messageAudience';
import { ProChat } from '@/components/pro/ProChat';
import { ProDocuments } from '@/components/pro/ProDocuments';
import { ProInsights } from '@/components/pro/ProInsights';
import { ProJourney } from '@/components/pro/ProJourney';
import { ProTests } from '@/components/pro/ProTests';
import { Thread } from '@/components/care/Thread';
import { ConfirmButton } from '@/components/ConfirmButton';
import { DateTimeField } from '@/components/DateTimeField';
import { Avatar, Body, Button, Card, Chips, Field, H2, Intro, Label, Pill, Progress, Row, Screen, Section, Small, TextCol } from '@/components/ui';
import { addDays, dayKey, fmtDay, fmtWhen, money, parseDay, relTime } from '@/lib/dates';
import { serverNowMs } from '@/lib/serverClock';
import { moneyEventAt } from '@/lib/financeRules';
import { uid } from '@/lib/id';
import { viewLogAction } from '@/lib/accessLog';
import { everyoneReleased, orgPaid } from '@/lib/chatRelease';
import { ProIntake } from '@/components/intake/IntakeParts';
import { ProReports } from '@/components/reports/ReportParts';
import { apptName } from '@/lib/labels';
import { restoreDraft } from '@/lib/refusedDraft';
import { answeringMembers, apptAttendance, boundaryAlignment, familyMembers, medAdherence, meetingsThisWeek, moneyThisMonth, pct } from '@/lib/scores';
import { medianReplyHours } from '@/lib/signals';
import { fileShown } from '@/lib/shownFile';
import { GuidanceCard } from '@/components/pro/GuidanceCard';
import { ProErrorBanner } from '@/components/pro/ProErrorBanner';
import { useFamily } from '@/store/FamilyStore';
import { usePro } from '@/store/ProStore';
import { TogetherSummary } from '@/components/pro/TogetherSummary';
import { useCaseload, type CaseRow } from '@/store/useCaseload';
import { colors, radius, space } from '@/theme';
import { SCOPES, type CareSession, type ChatMessage, type Scope } from '@/types';
import { signalText } from '@/components/care/signalText';

const TABS = ['overview', 'chat', 'insights', 'journey', 'tests', 'plan', 'documents', 'intake', 'reports', 'tasks', 'messages', 'notes', 'sessions'] as const;
type Tab = (typeof TABS)[number];
const isTab = (x: unknown): x is Tab => typeof x === 'string' && (TABS as readonly string[]).includes(x);
/**
 * A 24-hour SOS link is a conversation: no tasks or sessions, which the family's side has no screen for, and no
 * documents, which a family shares only with a practice it works with.
 */
// The SOS crisis line works a 24-hour session: no tasks, sessions, documents, intake or reports.
const CRISIS_TABS: readonly Tab[] = TABS.filter((x) => x !== 'tasks' && x !== 'sessions' && x !== 'documents' && x !== 'intake' && x !== 'reports');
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
  // Who the next message reaches, when the thread has something private in it and the practice chose.
  const [replyPick, setReplyPick] = useState<{ value: ReplyAudience; latest: string } | null>(null);
  const replyId = useRef<{ text: string; id: string } | null>(null);
  const { rows } = useCaseload();
  const { mode } = useFamily();
  const support = useFeature('support_center');
  const programs = useFeature('organization_programs');
  const row = rows.find((r) => r.c.link.familyId === id);
  // An unknown ?tab= (an old or mistyped link) opens the overview rather than a blank file.
  const [chosenTab, setTab] = useState<Tab>(isTab(initialTab) ? initialTab : 'overview');
  // What's typed stays through a look at another tab, and leaving asks first.
  const { draft, dirty } = useTabDrafts();
  // With the link gone there is nothing to go back to the text for.
  useUnsavedGuard(dirty && !!row);
  const recapOpen = useState<string | null>(null);
  const taskEdit = useTaskEdit();
  const taskWho = useState<string>('family');
  const taskDue = useState<(typeof DUE)[number]>('in3');
  const chatReply = useState<ChatMessage | null>(null);
  // Replying to an older message: the reply is written at the end of the chat.
  const [chatJump, setChatJump] = useState(0);
  // A tab this link doesn't have (a link from before, or the link became an SOS session) opens the overview.
  const tabs = row?.c.link.kind === 'crisis' ? CRISIS_TABS : TABS;
  const tab = tabs.includes(chosenTab) ? chosenTab : 'overview';
  // Which family's file is in front (complete care leaves for the caseload only if it still is).
  useFocusEffect(useCallback(() => (id ? fileShown(id) : undefined), [id]));

  // Logged only when something of the family's opened: a tab behind a lock card isn't "read your family chat".
  // Documents shared with the practice, or a release that names it: opening that tab is logged for the family too.
  // A family the practice pays for: every document that reached it counts.
  const sharedDocuments = !!row && ((row.c.family.documents ?? []).some((d) => row.c.link.licensed || (d.sharePro && d.audience !== 'mine')) || (row.c.family.releases ?? []).some((r) => r.orgId === row.c.link.orgId));
  const insightsReleased = !row?.c.link.licensed || everyoneReleased(row.c.family.members, row.c.family.chatReleases, row.c.link.orgId);
  const viewed = row ? viewLogAction(tab, row.c.link.scopes, row.c.family.insightsEnabled, (row.c.family.letters ?? []).some((l) => l.sharePro), sharedDocuments, insightsReleased) : null;
  // Again while it stays on screen (the chat keeps reading new messages) and when the app comes back to it: the server
  // keeps one entry per half hour, so a file left open for days still shows each time it was read. Only while it is on
  // screen: with another screen pushed on top (the AI Assistant), nothing of the family is being read here.
  const loggedFamily = row?.c.link.familyId;
  const [onScreen, setOnScreen] = useState(true);
  useFocusEffect(useCallback(() => {
    setOnScreen(true);
    return () => setOnScreen(false);
  }, []));
  useEffect(() => {
    if (!onScreen || !loggedFamily || !viewed) return;
    const familyId = loggedFamily;
    logView(familyId, viewed);
    // Just over the server's half hour, so a quicker second request isn't skipped as "within 30 minutes".
    const again = setInterval(() => logView(familyId, viewed), 31 * 60e3);
    const back = AppState.addEventListener('change', (s) => { if (s === 'active') logView(familyId, viewed); });
    return () => {
      clearInterval(again);
      back.remove();
    };
  }, [onScreen, loggedFamily, viewed]); // eslint-disable-line react-hooks/exhaustive-deps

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
  const replyNow = replyAudience(row.messages, f.members, link, serverNowMs());
  const replyOptions = replyNow.options;
  // A choice made before the family wrote again (a new urgent message) doesn't carry over to what's now a different reply.
  const latestFromFamily = row.messages.filter((m) => m.senderMemberId).reduce((newest, m) => (m.at > newest ? m.at : newest), '');
  const replyChosen = replyPick && replyPick.latest === latestFromFamily && replyOptions.includes(replyPick.value) ? replyPick.value : replyNow.auto;
  const replyLabels = Object.fromEntries(replyOptions.map((o) => [o, o === 'everyone' ? t('audience.everyone') : o === 'helpers' ? t('audience.helpers') : memberName(o)]));
  // Sent only when the practice chose: otherwise the server decides, from what it has now (this screen may be behind).
  const replyPicked = !!replyPick && replyPick.latest === latestFromFamily && replyOptions.includes(replyPick.value);
  const replyFields = !replyPicked ? {} : replyChosen === 'everyone' ? { audience: 'everyone' as const, hiddenFromRecovery: false } : replyChosen === 'helpers' ? { audience: 'helpers' as const, hiddenFromRecovery: true } : { answersMemberId: replyChosen, hiddenFromRecovery: true };

  return (
    <Screen endKey={tab === 'messages' ? `${link.id}:messages` : tab === 'chat' ? `${link.id}:chat:${chatJump}` : undefined} followKey={tab === 'messages' ? row.messages.length : tab === 'chat' ? f.chat?.length : undefined}>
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
        options={tabs}
        value={tab}
        onChange={setTab}
        labels={Object.fromEntries(tabs.map((x) => [x, t(`fileTabs.${x}`)])) as Record<Tab, string>}
        badges={{ messages: row.awaitingSince ? 1 : 0, tasks: row.overdue, insights: row.signals.some((x) => x.key === 'windowOpen') ? 1 : 0, tests: row.signals.filter((x) => x.key === 'positiveTest' || x.key === 'testMissed').length }}
      />

      {tab === 'overview' ? <Overview row={row} /> : null}
      {tab === 'chat' ? <ProChat row={row} draft={draft(`chat:${id}`)} replying={chatReply} onReplying={() => setChatJump((n) => n + 1)} /> : null}
      {tab === 'insights' ? <ProInsights row={row} /> : null}
      {tab === 'journey' ? <ProJourney row={row} /> : null}
      {tab === 'tests' ? <ProTests row={row} /> : null}
      {tab === 'plan' ? <Plan row={row} guidanceDraft={draft(`guidance:${id}`)} /> : null}
      {tab === 'documents' ? <ProDocuments row={row} /> : null}
      {tab === 'intake' ? <ProIntake row={row} /> : null}
      {tab === 'reports' ? <ProReports row={row} /> : null}
      {tab === 'tasks' ? <Tasks edit={taskEdit} row={row} draft={draft(`task:${id}`)} guidance={draft(`taskGuidance:${id}`)} who={taskWho} due={taskDue} /> : null}
      {tab === 'messages' ? (
        <View style={{ gap: space(3) }}>
          <Small>{(() => { const h = medianReplyHours(row.messages); return h === null ? t('replyNone') : t('replyStat', { hours: Math.max(1, Math.round(h)) }); })()}</Small>
          <Thread
            messages={row.messages}
            mineIs="pro"
            draft={draft(`messages:${id}`)}
            nameOf={(m) => (m.senderStaffId ? (m.senderStaffId === pro.meId ? t('common:you') : staffName(m.senderStaffId)) : memberName(m.senderMemberId))}
            // The choice stays until the family writes again: the next line of a private reply must not go to someone else.
            // One id per message across tries: a save can land and lose its answer.
            onSend={(text) => Promise.resolve(update((s) => s.messages.some((m) => m.id === (replyId.current?.text === text ? replyId.current.id : '')) ? s : ({ ...s, messages: [...s.messages, { ...replyFields, id: (replyId.current = replyId.current?.text === text ? replyId.current : { text, id: uid() }).id, familyId: link.familyId, orgId: s.org.id, senderStaffId: s.meId, text, at: new Date(serverNowMs()).toISOString() }] }))).then((out) => {
              if (out !== 'refused') replyId.current = null;
              return out;
            })}
            placeholder={t('messagePlaceholder', { family: f.familyName })}
            empty={t('noMessages')}
            // The server decides who reads a message as it's written; the practice sees which way it went.
            badge={(m) => {
              const reaches = (id?: string) => f.members.find((x) => x.id === id)?.role === 'recovery';
              return m.hiddenFromRecovery && !reaches(m.senderMemberId) && !reaches(m.answersMemberId) ? t('hiddenFromRecovery') : null;
            }}
            composerTop={replyOptions.length ? <Chips options={replyOptions} value={replyChosen} onChange={(value) => setReplyPick({ value, latest: latestFromFamily })} labels={replyLabels} /> : null}
            composerNote={replyOptions.length ? (replyChosen === 'everyone' ? t('audience.reachEveryone') : replyChosen === 'helpers' ? t('audience.reachHelpers') : t('audience.reachMember', { name: memberName(replyChosen) })) : null}
          />
        </View>
      ) : null}
      {tab === 'notes' ? <Notes familyId={link.familyId} draft={draft(`note:${id}`)} /> : null}
      {tab === 'overview' && link.kind !== 'crisis' && (support || mode === 'proDemo') && <Button icon="notifications" kind="secondary" title={t('partners:support')} onPress={() => router.push({pathname:'/pro/support',params:{family:link.familyId}})} />}
      {tab === 'overview' && link.kind !== 'crisis' && (programs || mode === 'proDemo') ?
        <Button kind="secondary" title={t('partners:manage')} icon="school"
          onPress={() => router.push({ pathname: '/pro/programs', params: { link: link.id } })} /> : null}
      {tab === 'sessions' ? <Sessions familyId={link.familyId} sessions={row.sessions} draftFor={(sid) => draft(`recap:${id}:${sid}`)} open={recapOpen} /> : null}
    </Screen>
  );
}

function Overview({ row: r }: { row: CaseRow }) {
  const { t } = useTranslation('pro');
  const { mode } = useFamily();
  // The family decides, per practice, whether AI may be used on what they share (the demo has no AI).
  const familyAiOff = mode === 'pro' && !r.c.link.aiAllowed;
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
  const spent = moneyThisMonth(f);
  const tiles: { key: string; scope: Scope; value: string; bar?: number | null }[] = [
    { key: 'meetings', scope: 'meetings', value: loActive ? `${meetingsThisWeek(f, loActive.id)}/${f.meetingGoals[loActive.id] ?? 0}` : '—', bar: loActive && f.meetingGoals[loActive.id] ? meetingsThisWeek(f, loActive.id) / f.meetingGoals[loActive.id] : null },
    { key: 'appts', scope: 'appointments', value: pct(apptAttendance(f)), bar: apptAttendance(f) },
    { key: 'meds', scope: 'meds', value: loActive ? pct(medAdherence(f, loActive.id)) : '—', bar: loActive ? medAdherence(f, loActive.id) : null },
    { key: 'align', scope: 'plan', value: pct(boundaryAlignment(f)), bar: boundaryAlignment(f) },
    { key: 'mood', scope: 'checkins', value: moodAvg === null ? '—' : `${moodAvg.toFixed(1)}/5`, bar: moodAvg === null ? null : moodAvg / 5 },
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

  const checkInNotes = [...f.checkIns].filter((c) => c.note).sort((a, b) => b.day.localeCompare(a.day)).slice(0, 5);

  // Shared with the practice only under each person's release (the database decides which rows arrive): newest first.
  const checkins = [...(f.locationCheckins ?? [])].sort((a, b) => b.at.localeCompare(a.at)).slice(0, 8);
  return (
    <View style={{ gap: space(4) }}>
      {r.c.link.licensed ? <Small>{t('licensedLine')}</Small> : null}
      {/* Not paying: what a plan would open up for this family (the trial's taste of it). */}
      {mode === 'pro' && pro && !orgPaid(pro.org) && (r.c.link.kind ?? 'ongoing') === 'ongoing' ? (
        <Card tint={colors.sunriseSoft} style={{ gap: space(2) }}>
          <Row>
            <Ionicons name="star" size={18} color={colors.sunrise} />
            <Body style={{ flex: 1, fontWeight: '800' }}>{t('paidPreview.title')}</Body>
          </Row>
          <Small style={{ color: colors.ink }}>{t('paidPreview.body', { family: f.familyName })}</Small>
          {pro.staff.find((x) => x.id === pro.meId)?.role === 'owner' ? (
            <Button small icon="card" title={t('billing.open')} onPress={() => router.push('/pro/billing')} />
          ) : (
            <Small>{t('paidPreview.staff')}</Small>
          )}
        </Card>
      ) : null}
      <Card style={{ gap: space(2.5) }}>
        <H2 style={{ fontSize: 15 }}>{t('attentionTitle')}</H2>
        {r.signals.length === 0 ? <Small>{t(Object.values(r.c.link.scopes).some(Boolean) ? 'onTrackLine' : 'nothingSharedLine')}</Small> : null}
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

      {/* What the family wrote in their check-ins, which the note's label says is shared with the practice. */}
      {s.checkins && checkInNotes.length ? (
        <Card style={{ gap: space(2) }}>
          <H2 style={{ fontSize: 15 }}>{t('checkInNotes')}</H2>
          {checkInNotes.map((c) => (
            <Small key={c.id} style={{ color: colors.ink }}>
              {memberName(c.memberId)} · {fmtDay(c.day)}: {c.note}
            </Small>
          ))}
        </Card>
      ) : null}

      <Card tint={colors.plumSoft} style={{ gap: space(2.5) }}>
        <Row>
          <Ionicons name="sparkles" size={18} color={colors.plum} />
          <H2 style={{ fontSize: 15, flex: 1 }}>{t('aiTitle')}</H2>
        </Row>
        {familyAiOff ? (
          <Small style={{ color: colors.ink }}>{t('familyAiOffBody')}</Small>
        ) : (
          <Row style={{ flexWrap: 'wrap', gap: 8 }}>
            {(['summary', 'draft_message', 'next_steps', 'session_prep', 'handoff', 'note_dap', 'note_soap'] as const).map((task) => (
              <Button key={task} small kind="secondary" title={t(`aiTasks.${task}`)} onPress={() => router.push({ pathname: '/pro/assistant', params: { family: r.c.link.familyId, task } })} />
            ))}
          </Row>
        )}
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

      {checkins.length ? (
        <Section title={t('locationTitle')}>
          {checkins.map((c) => (
            <Row key={c.id} style={{ alignItems: 'flex-start' }}>
              <Ionicons name="location" size={15} color={colors.bridge} style={{ marginTop: 2 }} />
              <View style={{ flex: 1 }}>
                <Small style={{ color: colors.ink }}>{[memberName(c.memberId), c.label, c.place].filter(Boolean).join(' · ')}</Small>
                <Small style={{ fontSize: 11 }}>
                  {fmtWhen(c.at)}
                  {c.outAt ? ` · ${t('locationLeft', { time: fmtWhen(c.outAt) })}` : ''}
                </Small>
              </View>
            </Row>
          ))}
        </Section>
      ) : null}
    </View>
  );
}

function Plan({ row: r, guidanceDraft }: { row: CaseRow; guidanceDraft: Draft }) {
  const { t } = useTranslation('pro');
  const { pro, update, staffName } = usePro();
  const f = r.c.family;
  // Only members who can answer for themselves agree to a boundary (as boundaries.tsx and boundaryAlignment count).
  const people = answeringMembers(f);
  const memberName = (mid?: string) => f.members.find((m) => m.id === mid)?.name ?? '';
  const staff = pro!.staff.filter((x) => x.status === 'active');
  const owner = pro!.staff.find((x) => x.id === pro!.meId)?.role === 'owner';
  const setLink = (patch: Partial<typeof r.c.link>) =>
    update((s) => ({ ...s, cases: s.cases.map((c) => (c.link.id === r.c.link.id ? { ...c, link: { ...c.link, ...patch } } : c)) }));
  return (
    <View style={{ gap: space(4) }}>
      <GuidanceCard key={r.c.link.id} guidance={r.c.link.guidance} save={(guidance) => setLink({ guidance })} kept={guidanceDraft} />

      <Card style={{ gap: space(2) }}>
        <Label>{t('leadTitle')}</Label>
        {/* Only the owner assigns who is responsible (the server holds to it); a one-person practice is responsible for all. */}
        {staff.length <= 1 ? (
          <Small>{t('leadSolo')}</Small>
        ) : owner ? (
          <Chips options={staff.map((x) => x.id)} value={r.c.link.leadStaffId ?? ''} onChange={(v) => setLink({ leadStaffId: v })} labels={Object.fromEntries(staff.map((x) => [x.id, x.name]))} />
        ) : (
          <>
            <Body>{staffName(r.c.link.leadStaffId) || t('unassigned')}</Body>
            <Small>{t('leadOwnerOnly')}</Small>
          </>
        )}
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
                    {b.thenText.replace(/[.!?\s]+$/, '')}.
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

// Keep the lock above the tabs. A delayed topic check must not change
// the audience, deadline or guidance of an intervening manual edit.
function useTaskEdit() {
  const [saving, setSaving] = useState(false);
  const [notSaved, setNotSaved] = useState(false);
  const lock = useRef(false);
  const version = useRef(0);
  return { saving, setSaving, notSaved, setNotSaved, lock, version };
}

function Tasks({ edit, row: r, draft, guidance, who: whoState, due: dueState }: { edit: ReturnType<typeof useTaskEdit>; row: CaseRow; draft: Draft; guidance: Draft; who: [string, Dispatch<SetStateAction<string>>]; due: [(typeof DUE)[number], Dispatch<SetStateAction<(typeof DUE)[number]>>] }) {
  const { t } = useTranslation('pro');
  const { mode } = useFamily();
  const { pro, update, staffName } = usePro();
  const f = r.c.family;
  const people = familyMembers(f);
  const memberName = (mid?: string) => f.members.find((m) => m.id === mid)?.name ?? '';
  const ppl = people;
  const nameOf = memberName;
  const [title, setTitle] = draft;
  const [detail, setDetail] = guidance;
  const [who, setWho] = whoState;
  const [due, setDue] = dueState;
  const { saving, setSaving, notSaved, setNotSaved, lock, version } = edit;
  const revision = version.current;
  function change(action: () => void) {
    if (lock.current) return;
    version.current++;
    setNotSaved(false);
    action();
  }
  const add = async () => {
    const typed = title.trim();
    if (!typed || lock.current || revision !== version.current) return;
    lock.current = true;
    version.current++;
    setSaving(true);
    setNotSaved(false);
    const off = DUE_OFFSET[due];
    try {
      const outcome = await update((s) => ({
        ...s,
        tasks: [...s.tasks, { id: uid(), familyId: r.c.link.familyId, orgId: s.org.id, assignedMemberId: who === 'family' ? undefined : who, title: typed, detail: detail.trim() || undefined, dueDay: off === null ? undefined : dayKey(addDays(new Date(), off)), createdByStaffId: s.meId, createdAt: new Date().toISOString() }],
      }));
      if (outcome === 'refused') setNotSaved(true);
      else {
        setTitle('');
        setDetail('');
      }
    } catch {
      setNotSaved(true);
    } finally {
      lock.current = false;
      setSaving(false);
    }
  };
  return (
    <View style={{ gap: space(4) }}>
      {mode === 'pro' && r.c.link.kind !== 'crisis' && r.c.link.scopes.plan && (
        <>
        <Preparation link={r.c.link.id} key={'prepare-'+r.c.link.id + pro?.meId} />
      <PlanReview key={'plan-' + r.c.link.id + pro?.meId} link={r.c.link.id} />
        <ReferralFitDraft key={r.c.link.id + pro?.meId} link={r.c.link.id} hasDraft={!!title.trim() || !!detail.trim()}
          fill={(text, advice, suggestedDue) => {
            if (title.trim() || detail.trim() || lock.current || revision !== version.current) return;
            version.current++;
            setNotSaved(false);
            setTitle(current=>current.trim()?current:text);
            if(advice) setDetail(current=>current.trim()?current:advice);
            if(suggestedDue) setDue(suggestedDue);
            setWho('family');
          }} />
        </>
      )}
      <Card style={{ gap: space(3) }}>
        <Field label={t('newTask')} value={title} editable={!saving} onChangeText={(v) => change(() => setTitle(v))} placeholder={t('taskPlaceholder')} />
        {!!detail && <Small>{t('starter.plan.confirm')}</Small>}
        <Field label={t('starter.plan.guidance')} value={detail} editable={!saving} onChangeText={(v) => change(() => setDetail(v))} multiline />
        <Label>{t('assignTo')}</Label>
        <Chips options={['family', ...ppl.map((p) => p.id)]} value={who} disabled={saving} onChange={(v) => change(() => setWho(v))} labels={{ family: t('wholeFamily'), ...Object.fromEntries(ppl.map((p) => [p.id, p.name])) }} />
        <Label>{t('dueLabel')}</Label>
        <Chips options={DUE} value={due} disabled={saving} onChange={(v) => change(() => setDue(v))} labels={Object.fromEntries(DUE.map((d) => [d, t(`dueOptions.${d}`)])) as Record<(typeof DUE)[number], string>} />
        {notSaved ? <Small style={{ color: colors.coralDeep }}>{t('notSavedKept')}</Small> : null}
        <Button title={t('assign')} icon="add" disabled={saving || !title.trim()} onPress={add} />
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

function Notes({ familyId, draft }: { familyId: string; draft: Draft }) {
  const { t } = useTranslation('pro');
  const { pro, me, update, staffName } = usePro();
  const [body, setBody] = draft;
  const [confirmNote, setConfirmNote] = useState<string | null>(null);
  const [notSaved, setNotSaved] = useState(false);
  const notes = pro!.notes.filter((n) => n.familyId === familyId).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return (
    <View style={{ gap: space(3) }}>
      <Intro icon="lock-closed" color={colors.muted}>
        {t('notesPrivate')}
      </Intro>
      <Card style={{ gap: space(2) }}>
        <TextInput value={body} onChangeText={(v) => { setBody(v); setNotSaved(false); }} multiline placeholder={t('notePlaceholder')} placeholderTextColor="#9AA5B1" style={{ minHeight: 80, fontSize: 15, color: colors.ink, textAlignVertical: 'top' }} />
        {notSaved ? <Small style={{ color: colors.coralDeep }}>{t('notSavedKept')}</Small> : null}
        <Button small title={t('addNote')} disabled={!body.trim()} onPress={async () => {
          const typed = body.trim();
          setBody('');
          setNotSaved(false);
          const outcome = await update((s) => ({ ...s, notes: [{ id: uid(), familyId, orgId: s.org.id, authorStaffId: s.meId, body: typed, createdAt: new Date(serverNowMs()).toISOString() }, ...s.notes] }));
          if (outcome === 'refused') {
            setBody((now) => restoreDraft(now, typed));
            setNotSaved(true);
          }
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

function Sessions({ familyId, sessions, draftFor, open }: { familyId: string; sessions: CareSession[]; draftFor: (sessionId: string) => Draft; open: [string | null, Dispatch<SetStateAction<string | null>>] }) {
  const { t } = useTranslation('pro');
  const { update, staffName } = usePro();
  const [when, setWhen] = useState<Date>(defaultSessionTime);
  const [recapFor, setRecapFor] = open;
  const [recap, setRecap] = draftFor(recapFor ?? '');
  const [recapNotSaved, setRecapNotSaved] = useState(false);
  // Sessions come oldest first; the newest past one with a recap is what a progress note is drafted from.
  const latestRecapped = [...sessions].reverse().find((x) => !!x.summary && new Date(x.at).getTime() < Date.now())?.id;
  const now = Date.now();
  const inPast = when.getTime() <= now;
  const setSession = (sid: string, patch: Partial<CareSession>) => update((s) => ({ ...s, sessions: s.sessions.map((x) => (x.id === sid ? { ...x, ...patch } : x)) }));
  // One booking per tap: a second tap before the save lands (or on the form's reset time) would book another session
  // the family then sees, and a session can only be cancelled, never removed.
  const scheduling = useRef(false);
  const bookedAt = (at: string) => sessions.some((x) => x.at === at && x.status !== 'cancelled');
  const schedule = async () => {
    if (inPast || scheduling.current) return;
    const at = when.toISOString();
    if (bookedAt(at)) return;
    scheduling.current = true;
    try {
      await update((s) => ({ ...s, sessions: [...s.sessions, { id: uid(), familyId, orgId: s.org.id, staffId: s.meId, at, kind: 'family_session', status: 'upcoming' }] }));
      // The time stays as booked (its button now off while that session stands, the session in the list below):
      // another booking is a time picked on purpose, not a default the form went back to.
    } finally {
      scheduling.current = false;
    }
  };
  return (
    <View style={{ gap: space(3) }}>
      <Card style={{ gap: space(2.5) }}>
        <Label>{t('scheduleTitle')}</Label>
        <DateTimeField value={when} onChange={setWhen} minimumDate={new Date()} label={t('scheduleTitle')} />
        {inPast ? <Small style={{ color: colors.coralDeep }}>{t('sessionInPast')}</Small> : null}
        <Button small icon="calendar" title={t('scheduleAt', { when: fmtWhen(when.toISOString()) })} disabled={inPast || bookedAt(when.toISOString())} onPress={schedule} />
      </Card>
      {[...sessions].reverse().map((s) => {
        const past = new Date(s.at).getTime() < now;
        return (
          <Card key={s.id} style={{ gap: 6 }}>
            <Row wrap style={{ justifyContent: 'space-between' }}>
              <TextCol>
                <Body style={{ fontWeight: '700' }}>{fmtWhen(s.at)}</Body>
              </TextCol>
              <Pill text={t(`sessionStatus.${s.status}`)} color={s.status === 'attended' ? colors.sage : s.status === 'missed' ? colors.coral : colors.bridge} />
            </Row>
            <Small>{staffName(s.staffId) || t('common:formerStaff')}</Small>
            {s.summary ? <Body style={{ color: colors.muted }}>{s.summary}</Body> : null}
            {/* The latest session with a recap: a progress-note draft from it (the AI Assistant writes from the latest one). */}
            {s.id === latestRecapped ? (
              <Row style={{ flexWrap: 'wrap', gap: 8 }}>
                {(['note_dap', 'note_soap'] as const).map((task) => (
                  <Button key={task} small kind="secondary" icon="document-text-outline" title={t(`aiTasks.${task}`)} onPress={() => router.push({ pathname: '/pro/assistant', params: { family: familyId, task } })} />
                ))}
              </Row>
            ) : null}
            {s.status === 'upcoming' && !past ? <CalendarInvite id={s.id} at={s.at} /> : null}
            {s.status === 'upcoming' && past ? (
              <Row style={{ flexWrap: 'wrap', gap: 8 }}>
                <Button small kind="success" title={t('markAttended')} onPress={() => { setSession(s.id, { status: 'attended' }); setRecapFor(s.id); setRecapNotSaved(false); }} />
                <Button small kind="danger" title={t('markMissed')} onPress={() => setSession(s.id, { status: 'missed' })} />
              </Row>
            ) : null}
            {s.status === 'upcoming' && !past ? <ConfirmButton title={t('cancelSession')} message={t('cancelSessionConfirm', { when: fmtWhen(s.at) })} dismissTitle={t('keepSession')} onConfirm={() => setSession(s.id, { status: 'cancelled' })} /> : null}
            {s.status === 'attended' && !s.summary && recapFor !== s.id ? <Button small kind="secondary" icon="create" title={t('addRecap')} onPress={() => { setRecapFor(s.id); setRecapNotSaved(false); }} /> : null}
            {recapFor === s.id ? (
              <View style={{ gap: 6 }}>
                <Field value={recap} onChangeText={(v) => { setRecap(v); setRecapNotSaved(false); }} multiline placeholder={t('recapPlaceholder')} />
                <Small>{t('recapShared')}</Small>
                {recapNotSaved ? <Small style={{ color: colors.coralDeep }}>{t('notSavedKept')}</Small> : null}
                {/* The box stays until the server has it: a refused save keeps what was typed here. */}
                <Button small title={t('common:actions.save')} disabled={!recap.trim()} onPress={async () => {
                  setRecapNotSaved(false);
                  if ((await setSession(s.id, { summary: recap.trim() })) === 'refused') return setRecapNotSaved(true);
                  setRecap('');
                  setRecapFor((open) => (open === s.id ? null : open));
                }} />
              </View>
            ) : null}
          </Card>
        );
      })}
    </View>
  );
}
