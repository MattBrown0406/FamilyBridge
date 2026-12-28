import { Preparation } from '@/components/care/Preparation';
import { router } from 'expo-router';
import { useFeature } from '@/lib/featureSwitches';
import { Ionicons } from '@expo/vector-icons';
import { ChatReleasePrompt } from '@/components/care/ChatRelease';
import { IntakePrompt } from '@/components/intake/IntakeParts';
import { AuthorizationPrompt } from '@/components/reports/ReportParts';
import { FamilyPlanEnded } from '@/components/plan/PlanNotices';
import { CoachingAfterSosOffer } from '@/components/ServiceOffers';
import { EasyHome } from '@/components/EasyHome';
import { useEasyView } from '@/components/EasyView';
import { InviteNextCard } from '@/components/InviteNextCard';
import { MyProgressCard } from '@/components/recovery/MyProgressCard';
import { FirstRunCard } from '@/components/today/FirstRunCard';
import { TellMeCard } from '@/components/today/TellMeCard';
import { TodayFocus, type TodayTodo } from '@/components/today/TodayFocus';
import { WhatsGoingOnCard } from '@/components/hubs/WhatsGoingOnCard';
import { StartDetailsCard, useStartDetails } from '@/components/StartDetailsCard';
import { useEffect } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { Button, Screen, Small } from '@/components/ui';
import { addDays, dayKey, fmtDay, fmtDayYear, fmtWhen, money, parseDay } from '@/lib/dates';
import { apptName } from '@/lib/labels';
import { forgetPendingRequest } from '@/lib/pendingRequest';
import { beforeMedStart, canManageFamily, moneyApprovers, visibleMeds } from '@/lib/scores';
import { useTogether } from '@/components/together/useTogether';
import { carryingALot, currentPact, doneBy, hasSignedLatest, helpRequest, lessonOfWeek, lessonOpen, myResponse, signers, trackFor } from '@/lib/together';
import { useNow } from '@/lib/useNow';
import { usePlus } from '@/components/PlusUpsell';
import { kitStatus, lowerTolerance, onDuty, radar } from '@/lib/safety';
import { waitingFor } from '@/lib/locationRules';
import { serverNowMs } from '@/lib/serverClock';
import { familyShifts, shiftsToRaise } from '@/lib/shifts';
import { myMoneyLock, receiptsToLookAt, requesterMustAct } from '@/lib/moneyTypes';
import { remindsApptCheckIn, remindsDoses, remindsKit } from '@/lib/todayReminders';
import { useFamily } from '@/store/FamilyStore';
import { colors } from '@/theme';

/** One of Today's to-dos: the next step is picked from these (src/lib/nextStep.ts), the rest are "Also today". */
type Todo = TodayTodo;

/** Home: Easy view's simpler Home while that is on, else Today as it always was (switching back restores everything). */
export default function Home() {
  const { mode } = useFamily();
  // In the family: a request this account was waiting on was approved, whenever that happened. Here, before the Easy
  // view branch: Easy view never mounts Today, and a grandparent who joined in Easy view and later left (or was removed)
  // was told on the next screen that the request "wasn't approved".
  useEffect(() => {
    if (mode === 'synced') void forgetPendingRequest();
  }, [mode]);
  return useEasyView().on ? <EasyHome /> : <Today />;
}

/** Today, the full app's home (also what the tests mount). */
export function Today() {
  const plus = usePlus();
  const programs = useFeature('family_programs');
  const { t } = useTranslation('today');
  const { t: tt } = useTranslation('together');
  const { t: tp } = useTranslation('program');
  const { t: ts } = useTranslation('safety');
  const { t: tl } = useTranslation('location');
  const { t: tsh } = useTranslation('shifts');
  const { state, me, member, mode } = useFamily();
  const { lovedName, helper, demo, round } = useTogether();
  // A family just started on this phone: where things are is asked here, the first time it matters (not at setup).
  const details = useStartDetails(helper);
  const now = new Date(useNow());
  const today = dayKey(now);
  const hour = now.getHours();
  const greeting = hour < 12 ? 'morning' : hour < 17 ? 'afternoon' : 'evening';

  const todos: Todo[] = [];
  // Together: the window opening comes first, then anyone struggling to hold the line.
  const help = helper ? helpRequest(state, now) : undefined;
  if (help) todos.push({ key: `help-${help.id}`, icon: 'sunny', color: colors.sage, title: tt('today.window', { name: lovedName }), sub: tt('today.windowSub'), href: '/tools/treatment-plan', kind: 'helpWindow' });
  // Family safety: a higher overdose-risk window, warning signs adding up, and naloxone that needs replacing.
  if (helper && lowerTolerance(state, now)) todos.push({ key: 'tolerance', icon: 'alert-circle', color: colors.coral, title: ts('today.tolerance', { name: lovedName }), sub: ts('today.toleranceSub'), href: '/tools/naloxone', kind: 'overdoseRisk' });
  // Someone asked where I am: answering is always my choice, so it comes near the top.
  // (By the server's clock: that is the one a request lapses by.)
  const serverNow = serverNowMs(now.getTime());
  for (const req of waitingFor(state, me.id, serverNow)) {
    todos.push({ key: `where-${req.id}`, icon: 'location', color: colors.sunrise, title: tl('today.asked', { name: member(req.requesterId)?.name ?? tl('someone') }), sub: tl('today.askedSub'), href: '/tools/location', kind: 'locationAsked' });
  }
  // And someone answered what I asked: for the next two hours, the way to their answer is here (the push only opens the app).
  for (const req of state.locationRequests) {
    if (req.requesterId !== me.id || req.status !== 'shared' || !req.respondedAt || serverNow - new Date(req.respondedAt).getTime() >= 2 * 3600e3) continue;
    todos.push({ key: `answered-${req.id}`, icon: 'location', color: colors.sage, title: tl('today.answered', { name: member(req.targetId)?.name ?? tl('someone') }), sub: tl('today.answeredSub'), href: '/tools/location', kind: 'locationAnswered' });
  }
  // Something has shifted in the last two weeks (helpers only; the same rules the daily alert uses).
  const raised = helper ? shiftsToRaise(familyShifts(state, now)) : [];
  if (raised.length) todos.push({ key: 'shift', icon: 'pulse', color: colors.sunrise, title: tsh('today.title'), sub: tsh('today.sub', { count: raised.length }), href: '/tools/insights', kind: 'shift' });
  const signs = helper || (me.role === 'recovery' && state.radarShared) ? radar(state, now) : undefined;
  if (signs?.level === 'huddle') todos.push({ key: 'huddle', icon: 'people', color: colors.coral, title: ts('today.huddle'), sub: ts('today.huddleSub', { count: signs.signs.length }), href: '/tools/radar', kind: 'huddle' });
  const synced = mode === 'synced';
  // A kit whose holder has no account or left reminds its creator, or a parent or partner (see remindsKit).
  for (const k of state.naloxoneKits.filter((x) => remindsKit(state, me, synced, demo, x))) {
    const st = kitStatus(k, now);
    if (st === 'expired' || st === 'expiring') todos.push({ key: `kit-${k.id}`, icon: 'medkit', color: st === 'expired' ? colors.coral : colors.sunrise, title: st === 'expired' ? ts('today.kitExpired') : ts('today.kitExpiring', { day: fmtDayYear(k.expiresOn!) }), sub: ts('today.kitSub', { where: k.location }), href: '/tools/naloxone', kind: 'kit' });
  }
  if (helper) {
    const since = now.getTime() - 2 * 864e5;
    for (const a of state.asks.filter((x) => x.response === 'struggling' && x.memberId !== me.id && new Date(x.createdAt).getTime() > since)) {
      todos.push({ key: `support-${a.id}`, icon: 'heart', color: colors.coral, title: tt('today.support', { name: member(a.memberId)?.name ?? '' }), sub: tt('today.supportSub'), href: '/tools/ask', kind: 'someoneStruggling' });
    }
  }
  const pact = currentPact(state);
  if (pact && !hasSignedLatest(state, me.id) && signers(state, demo).some((m) => m.id === me.id)) {
    todos.push({ key: 'pact', icon: 'ribbon', color: colors.plum, title: tt('today.sign'), sub: tt('today.signSub', { version: pact.version }), href: '/tools/pact', kind: 'pactToSign' });
  }
  if (helper && !myResponse(state, me.id, round)) {
    todos.push({ key: 'alignment', icon: 'git-network', color: colors.plum, title: tt('today.check'), sub: tt('today.checkSub'), href: '/tools/alignment-check', kind: 'alignmentCheck' });
  }
  const lesson = lessonOfWeek(state, now);
  // Not one past the free lessons: it would lead to the upgrade screen every day, and it can't be cleared.
  if (helper && state.programStartedAt && !doneBy(state, lesson).includes(me.id) && lessonOpen(trackFor(state.stage), lesson, plus)) {
    todos.push({ key: 'lesson', icon: 'school', color: colors.bridge, title: tt('today.lesson', { title: tp(`tracks.${trackFor(state.stage)}.lessons.${lesson}.title`, { name: lovedName }) }), sub: tt('today.lessonSub', { minutes: 5 }), href: { pathname: '/tools/lesson/[key]', params: { key: lesson } }, kind: 'lesson' });
  }
  if (helper && carryingALot(state, me.id)) {
    todos.push({ key: 'carrying', icon: 'heart-circle', color: colors.coral, title: tt('today.carrying'), sub: tt('today.carryingSub'), href: '/tools/support', kind: 'carrying' });
  }
  // Money votes and the family agreement only work once relatives join: nudge until someone else has an account.
  const others = state.members.filter((m) => m.id !== me.id && m.userId && !m.left && m.role !== 'professional');
  if (mode === 'synced' && me.role !== 'professional' && !others.length && !(state.pendingMembers ?? []).length) {
    todos.push({ key: 'invite', icon: 'person-add', color: colors.bridge, title: t('todo.invite'), sub: t('todo.inviteSub'), href: '/tools/family', kind: 'invite' });
  }
  if (canManageFamily(me, state.members, mode === 'demo')) {
    for (const p of state.pendingMembers ?? []) {
      todos.push({ key: `join-${p.id}`, icon: 'person-add', color: colors.sunrise, title: t('todo.wantsToJoin', { name: p.name }), sub: t('todo.wantsToJoinSub'), href: '/tools/family', kind: 'joinRequest' });
    }
  }
  // Receipts (proof for money requests): one waiting for this person to look at it (they decide and didn't ask), and
  // this person's own receipt that keeps them from asking again. No purpose or file contents here.
  const approverIds = moneyApprovers(state.members, mode !== 'synced').map((m) => m.id);
  for (const req of receiptsToLookAt(state.financeRequests, me.id, approverIds, state.financeRules)) {
    todos.push({ key: `receipt-${req.id}`, icon: 'receipt', color: colors.sunrise, title: t('todo.receiptLook', { name: member(req.requesterId)?.name ?? t('todo.someone') }), sub: t('todo.receiptLookSub'), href: '/tools/finances', kind: 'receiptToLook' });
  }
  // (Someone who isn't a parent or partner is also held by a receipt owed on what they logged for someone with no account.)
  const owedReceipt = myMoneyLock(state.financeRequests, me.id, state.members, approverIds, state.financeRules);
  if (owedReceipt) {
    const act = requesterMustAct(owedReceipt);
    todos.push({ key: 'my-receipt', icon: act ? 'camera' : 'hourglass', color: colors.sunrise, title: act ? t('todo.sendReceipt', { amount: money(owedReceipt.amount) }) : t('todo.receiptWaiting'), sub: act ? t('todo.sendReceiptSub') : t('todo.receiptWaitingSub'), href: '/tools/finances', kind: act ? 'receiptOwed' : 'receiptWaiting' });
  }
  const canVote = moneyApprovers(state.members, mode !== 'synced').some((m) => m.id === me.id);
  for (const req of state.financeRequests) {
    if (req.status === 'pending' && canVote && req.requesterId !== me.id && !req.votes[me.id]) {
      todos.push({ key: req.id, icon: 'wallet', color: colors.sunrise, title: t('todo.moneyRequested', { name: member(req.requesterId)?.name ?? t('todo.someone'), amount: money(req.amount) }), sub: req.purpose, href: '/tools/finances', kind: 'moneyVote' });
    }
  }
  for (const b of state.boundaries) {
    if (me.role !== 'professional' && !b.agreements[me.id]) {
      todos.push({ key: b.id, icon: 'shield-checkmark', color: colors.plum, title: t('todo.boundary'), sub: t('todo.boundarySub', { ifText: b.ifText }), href: '/tools/boundaries', kind: 'boundaryToAgree' });
    }
  }
  for (const a of state.appointments) {
    const when = new Date(a.at);
    // Also a no-account member's appointment, for a parent or partner (nobody else would check in on it).
    if (a.status === 'upcoming' && when < now && remindsApptCheckIn(state, me, synced, demo, a)) {
      todos.push({ key: a.id, icon: 'calendar', color: colors.coral, title: t('todo.apptCheckIn', { title: apptName(a, t) }), sub: t('todo.apptCheckInSub', { when: fmtWhen(a.at) }), href: '/tools/appointments', kind: 'apptCheckIn' });
    } else if (a.memberId === me.id && a.status === 'upcoming' && dayKey(when) === today) {
      todos.push({ key: a.id, icon: 'calendar-outline', color: colors.bridge, title: apptName(a, t), sub: a.provider ? `${fmtWhen(a.at)} · ${a.provider}` : fmtWhen(a.at), href: '/tools/appointments', kind: 'apptToday' });
    }
  }
  // Your medications and those you look after (a member with no account), as the medications screen does.
  for (const med of state.medications.filter((m) => remindsDoses(state, me.id, synced, m))) {
    // A dose time from before the medication was added today isn't due (as in the medications grid).
    const missing = med.times.filter((tm) => !beforeMedStart(med, today, tm) && !state.doseLogs.some((l) => l.medId === med.id && l.day === today && l.time === tm));
    const whose = med.memberId === me.id ? '' : ` · ${member(med.memberId)?.name ?? ''}`;
    if (missing.length) todos.push({ key: med.id, icon: 'medical', color: colors.sage, title: `${med.name} ${med.dose}${whose}`, sub: t('todo.dosesLeft', { count: missing.length }), href: '/tools/medications', kind: 'doses' });
  }
  for (const med of visibleMeds(state, me.id, mode === 'synced')) {
    // A member who left: nobody can refill or clear their medication, so it isn't a to-do.
    if (state.members.find((m) => m.id === med.memberId)?.left) continue;
    if (med.refillDate && parseDay(med.refillDate) <= addDays(now, 5)) {
      todos.push({ key: `refill-${med.id}`, icon: 'refresh-circle', color: colors.sunrise, title: t('todo.refillDue', { med: med.name }), sub: t('todo.refillSub', { name: member(med.memberId)?.name, day: fmtDay(med.refillDate) }), href: '/tools/medications', kind: 'refill' });
    }
  }
  const duty = helper ? onDuty(state, now) : undefined;
  if (duty?.id === me.id && !state.outreach.some((o) => o.memberId === me.id && dayKey(new Date(o.sentAt)) === today)) {
    todos.push({ key: 'outreach', icon: 'chatbubbles', color: colors.bridge, title: ts('today.outreachDay', { name: lovedName }), sub: ts('today.outreachDaySub'), href: '/tools/outreach', kind: 'outreachDay' });
  }
  if (me.role !== 'professional' && !state.checkIns.some((c) => c.memberId === me.id && c.day === today)) {
    todos.push({ key: 'checkin', icon: 'heart', color: colors.coral, title: t('todo.checkin'), sub: t('todo.checkinSub'), href: '/tools/check-in', kind: 'checkIn' });
  }

  return (
    <Screen>
      <View style={{ gap: 2 }}>
        <Small>{state.familyName}</Small>
        <Text style={styles.greeting}>{t(`greeting.${greeting}`, { name: me.name })}</Text>
      </View>

      {/* Until this person answers the release of the practice that pays for the family. */}
      {mode === 'synced' && helper && <Preparation key={me.id} />}
      <ChatReleasePrompt />
      <IntakePrompt />
      <AuthorizationPrompt />
      <FamilyPlanEnded state={state} isRecovery={me.role === 'recovery'} />

      {/* A family started on this phone without saying where things are: asked here, the first time it matters. */}
      {details.pending ? <StartDetailsCard onDone={details.finish} /> : null}
      {/* Right after sign-up: words and a plan for what they said is happening, for this one person. */}
      <FirstRunCard />

      {/* 7.0: ONE next step (crisis always wins), the Coach as the front door, What's going on (or, for the person in
          recovery, their own progress), then everything else waiting as "Also today". The rest of the old dashboard is
          on What's going on (days, latest win, unity score) and Life (care team, money). */}
      <TodayFocus todos={todos} helper={helper} hold={details.pending}>
        <TellMeCard recovery={me.role === 'recovery'} />
        {me.role === 'recovery' ? <MyProgressCard /> : <WhatsGoingOnCard />}
      </TodayFocus>

      {/* Inviting the family is an offer, after the person's own next step (it never holds anything up). */}
      <InviteNextCard />
      {helper && (demo || programs) ? <Button kind="secondary" icon="compass" title={t('journey:today')} onPress={() => router.push('/tools/family-programs')} /> : null}
      {/* Shows only when it applies (an SOS session just ended). */}
      <CoachingAfterSosOffer />
      {/* No consult offer from Family Insights reads: since 7.0 they carry no readiness window (an older read's window was
          a rating 7.0 no longer shows). ConsultOffer stays for when Matt picks a new trigger. */}
    </Screen>
  );
}

const styles = StyleSheet.create({
  greeting: { fontSize: 26, fontWeight: '800', color: colors.ink, letterSpacing: -0.5 },
});
