import { Ionicons } from '@expo/vector-icons';
import { HandoffReview } from '@/components/care/HandoffReview';
import { CoachingAfterSosOffer, ConsultOffer } from '@/components/ServiceOffers';
import { FirstStepCard } from '@/components/FirstStepCard';
import { isLinkLive } from '@/store/careMap';
import { LinearGradient } from 'expo-linear-gradient';
import { router, type Href } from 'expo-router';
import { Image, Pressable, StyleSheet, Text, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { Avatar, Body, Button, Card, H2, type IconName, Label, Pill, Progress, Row, Screen, Section, Small } from '@/components/ui';
import { addDays, dayKey, fmtDay, fmtWhen, money, parseDay, relTime } from '@/lib/dates';
import { apptName } from '@/lib/labels';
import { familyPendingHandoffs } from '@/lib/handoffs';
import { daysInRecovery } from '@/lib/recoveryDays';
import { canManageFamily, isApprover, milestone, moneyThisMonth, pct, recoveryMember, unityScore, visibleMeds } from '@/lib/scores';
import { useTogether } from '@/components/together/useTogether';
import { carryingALot, currentPact, doneBy, hasSignedLatest, helpRequest, lessonOfWeek, myResponse, signers, trackFor } from '@/lib/together';
import { kitStatus, lowerTolerance, onDuty, radar } from '@/lib/safety';
import { useFamily } from '@/store/FamilyStore';
import { useCare } from '@/store/useCare';
import { colors, radius, space } from '@/theme';

interface Todo {
  key: string;
  icon: IconName;
  color: string;
  title: string;
  sub: string;
  href: Href;
}

function CareTeamCard() {
  const { t } = useTranslation('careTeam');
  const { me } = useFamily();
  const { care, canToggleTask } = useCare();
  const links = care.links.filter((l) => isLinkLive(l));
  if (!links.length) return null;
  const now = Date.now();
  const next = care.sessions.filter((s) => s.status === 'upcoming' && new Date(s.at).getTime() > now).sort((a, b) => a.at.localeCompare(b.at))[0];
  const myTasks = care.tasks.filter((x) => !x.doneAt && canToggleTask(x));
  const lastMine = care.messages.filter((m) => m.senderMemberId === me.id).map((m) => m.at).sort().pop() ?? '';
  const fresh = care.messages.filter((m) => m.senderStaffId && m.at > lastMine).sort((a, b) => b.at.localeCompare(a.at))[0];
  const org = care.orgs.find((o) => o.id === (fresh?.orgId ?? links[0].orgId));
  const staff = (id?: string) => care.staff.find((s) => s.id === id)?.name ?? org?.name ?? '';
  return (
    <Section title={t('todayTitle')}>
      <Pressable onPress={() => router.push(links.length === 1 ? { pathname: '/tools/professional/[orgId]', params: { orgId: links[0].orgId } } : '/tools/professionals')}>
        <Card style={{ gap: space(2.5) }}>
          <Row>
            <Ionicons name="briefcase" size={18} color={colors.bridgeDeep} />
            <Text style={{ flex: 1, fontWeight: '800', color: colors.ink }}>{links.length === 1 ? org?.name : t('practicesCount', { count: links.length })}</Text>
            <Ionicons name="chevron-forward" size={16} color={colors.muted} />
          </Row>
          {fresh ? (
            <View style={{ backgroundColor: colors.bridgeSoft, borderRadius: 12, padding: space(3), gap: 2 }}>
              <Small style={{ fontWeight: '700', color: colors.bridgeDeep }}>{t('newFrom', { name: staff(fresh.senderStaffId) })}</Small>
              <Small numberOfLines={2} style={{ color: colors.ink }}>{fresh.text}</Small>
            </View>
          ) : null}
          <Row style={{ flexWrap: 'wrap', gap: 6 }}>
            {next ? <Pill text={t('nextSession', { when: fmtWhen(next.at) })} icon="calendar" color={colors.bridge} /> : null}
            {myTasks.length ? <Pill text={t('yourTasks', { count: myTasks.length })} icon="checkbox" color={colors.sunrise} /> : null}
          </Row>
        </Card>
      </Pressable>
    </Section>
  );
}

/** FIIS on the dashboard: the readiness window, today's headline and this person's next line. */
function InsightsCard() {
  const { t } = useTranslation('insights');
  const { state, me } = useFamily();
  if (me.role === 'recovery') return null;
  const loved = recoveryMember(state);
  const name = loved?.name ?? t('lovedOne');
  const d = state.insights?.[0]?.data;
  const tone = !d ? colors.plum : d.window.state === 'open' ? colors.sage : d.window.state === 'opening' ? colors.sunrise : colors.plum;
  const mine = d?.coaching.find((c) => c.memberId === me.id);
  const top = d?.messengers[0]?.memberId === me.id;
  return (
    <Pressable onPress={() => router.push('/tools/insights')} accessibilityRole="button">
      <Card tint={`${tone}10`} style={{ gap: space(2.5), borderColor: `${tone}55` }}>
        <Row>
          <Ionicons name="sparkles" size={18} color={tone} />
          <Text style={{ flex: 1, fontWeight: '800', color: colors.ink }}>{t('title')}</Text>
          {d ? <Pill text={t(`window.headline.${d.window.state}`)} color={tone} /> : null}
        </Row>
        {d?.safety ? <Body style={{ color: colors.coral, fontWeight: '700' }}>{d.safety}</Body> : null}
        <Body>{d ? d.headline : t('today.empty', { name })}</Body>
        {top ? <Pill text={t('messengers.you')} color={colors.sage} icon="star" /> : null}
        {mine ? (
          <View style={{ backgroundColor: colors.card, borderRadius: 12, padding: space(3), gap: 2 }}>
            <Small style={{ fontWeight: '700', color: colors.bridgeDeep }}>{t('coaching.next')}</Small>
            <Small style={{ color: colors.ink }}>“{mine.nextLine}”</Small>
          </View>
        ) : null}
        <Row style={{ justifyContent: 'flex-end' }}>
          <Small style={{ color: tone, fontWeight: '700' }}>{t('today.open')}</Small>
          <Ionicons name="chevron-forward" size={14} color={tone} />
        </Row>
      </Card>
    </Pressable>
  );
}

export default function Today() {
  const { t } = useTranslation('today');
  const { t: tt } = useTranslation('together');
  const { t: tp } = useTranslation('program');
  const { t: ts } = useTranslation('safety');
  const { state, me, member, mode } = useFamily();
  const { lovedName, helper, current, demo, round } = useTogether();
  const now = new Date();
  const today = dayKey(now);
  const r = recoveryMember(state);
  // The days counter shows only when a start day is saved, whatever the stage: a family that signed up while still
  // using has none until a helper moves the stage on; families from before stage-first onboarding keep theirs.
  const days = daysInRecovery(state, now);
  const counting = days !== null;
  const sober = days ?? 0;
  const { next, prev } = milestone(sober);
  const baseUnity = unityScore(state, now);
  // "On the same page" comes from the Alignment Check once the family has taken it.
  const unity = (() => {
    if (current?.score == null) return baseUnity;
    const parts = baseUnity.parts.map((p) => (p.key === 'align' ? { ...p, value: current.score! / 100 } : p));
    const known = parts.filter((p) => p.value !== null) as { value: number }[];
    return { score: Math.round((known.reduce((x, p) => x + p.value, 0) / known.length) * 100), parts };
  })();
  const hour = now.getHours();
  const greeting = hour < 12 ? 'morning' : hour < 17 ? 'afternoon' : 'evening';

  const todos: Todo[] = [];
  // Together: the window opening comes first, then anyone struggling to hold the line.
  const help = helper ? helpRequest(state, now) : undefined;
  if (help) todos.push({ key: `help-${help.id}`, icon: 'sunny', color: colors.sage, title: tt('today.window', { name: lovedName }), sub: tt('today.windowSub'), href: '/tools/treatment-plan' });
  // Family safety: a higher overdose-risk window, warning signs adding up, and naloxone that needs replacing.
  if (helper && lowerTolerance(state, now)) todos.push({ key: 'tolerance', icon: 'alert-circle', color: colors.coral, title: ts('today.tolerance', { name: lovedName }), sub: ts('today.toleranceSub'), href: '/tools/naloxone' });
  const signs = helper || (me.role === 'recovery' && state.radarShared) ? radar(state, now) : undefined;
  if (signs?.level === 'huddle') todos.push({ key: 'huddle', icon: 'people', color: colors.coral, title: ts('today.huddle'), sub: ts('today.huddleSub', { count: signs.signs.length }), href: '/tools/radar' });
  for (const k of state.naloxoneKits.filter((x) => x.holderId === me.id || (!x.holderId && x.createdBy === me.id))) {
    const st = kitStatus(k, now);
    if (st === 'expired' || st === 'expiring') todos.push({ key: `kit-${k.id}`, icon: 'medkit', color: st === 'expired' ? colors.coral : colors.sunrise, title: st === 'expired' ? ts('today.kitExpired') : ts('today.kitExpiring', { day: fmtDay(k.expiresOn!) }), sub: ts('today.kitSub', { where: k.location }), href: '/tools/naloxone' });
  }
  if (helper) {
    const since = now.getTime() - 2 * 864e5;
    for (const a of state.asks.filter((x) => x.response === 'struggling' && x.memberId !== me.id && new Date(x.createdAt).getTime() > since)) {
      todos.push({ key: `support-${a.id}`, icon: 'heart', color: colors.coral, title: tt('today.support', { name: member(a.memberId)?.name ?? '' }), sub: tt('today.supportSub'), href: '/tools/ask' });
    }
  }
  const pact = currentPact(state);
  if (pact && !hasSignedLatest(state, me.id) && signers(state, demo).some((m) => m.id === me.id)) {
    todos.push({ key: 'pact', icon: 'ribbon', color: colors.plum, title: tt('today.sign'), sub: tt('today.signSub', { version: pact.version }), href: '/tools/pact' });
  }
  if (helper && !myResponse(state, me.id, round)) {
    todos.push({ key: 'alignment', icon: 'git-network', color: colors.plum, title: tt('today.check'), sub: tt('today.checkSub'), href: '/tools/alignment-check' });
  }
  const lesson = lessonOfWeek(state, now);
  if (helper && state.programStartedAt && !doneBy(state, lesson).includes(me.id)) {
    todos.push({ key: 'lesson', icon: 'school', color: colors.bridge, title: tt('today.lesson', { title: tp(`tracks.${trackFor(state.stage)}.lessons.${lesson}.title`, { name: lovedName }) }), sub: tt('today.lessonSub', { minutes: 5 }), href: { pathname: '/tools/lesson/[key]', params: { key: lesson } } });
  }
  if (helper && carryingALot(state, me.id)) {
    todos.push({ key: 'carrying', icon: 'heart-circle', color: colors.coral, title: tt('today.carrying'), sub: tt('today.carryingSub'), href: '/tools/support' });
  }
  // Money votes and the family agreement only work once relatives join: nudge until someone else has an account.
  const others = state.members.filter((m) => m.id !== me.id && m.userId && !m.left && m.role !== 'professional');
  if (mode === 'synced' && me.role !== 'professional' && !others.length && !(state.pendingMembers ?? []).length) {
    todos.push({ key: 'invite', icon: 'person-add', color: colors.bridge, title: t('todo.invite'), sub: t('todo.inviteSub'), href: '/tools/family' });
  }
  if (canManageFamily(me, state.members, mode === 'demo')) {
    for (const p of state.pendingMembers ?? []) {
      todos.push({ key: `join-${p.id}`, icon: 'person-add', color: colors.sunrise, title: t('todo.wantsToJoin', { name: p.name }), sub: t('todo.wantsToJoinSub'), href: '/tools/family' });
    }
  }
  for (const req of state.financeRequests) {
    if (req.status === 'pending' && isApprover(me) && req.requesterId !== me.id && !req.votes[me.id]) {
      todos.push({ key: req.id, icon: 'wallet', color: colors.sunrise, title: t('todo.moneyRequested', { name: member(req.requesterId)?.name ?? t('todo.someone'), amount: money(req.amount) }), sub: req.purpose, href: '/tools/finances' });
    }
  }
  for (const b of state.boundaries) {
    if (me.role !== 'professional' && !b.agreements[me.id]) {
      todos.push({ key: b.id, icon: 'shield-checkmark', color: colors.plum, title: t('todo.boundary'), sub: t('todo.boundarySub', { ifText: b.ifText }), href: '/tools/boundaries' });
    }
  }
  for (const a of state.appointments) {
    const when = new Date(a.at);
    if (a.memberId === me.id && a.status === 'upcoming' && when < now) {
      todos.push({ key: a.id, icon: 'calendar', color: colors.coral, title: t('todo.apptCheckIn', { title: apptName(a, t) }), sub: t('todo.apptCheckInSub', { when: fmtWhen(a.at) }), href: '/tools/appointments' });
    } else if (a.memberId === me.id && a.status === 'upcoming' && dayKey(when) === today) {
      todos.push({ key: a.id, icon: 'calendar-outline', color: colors.bridge, title: apptName(a, t), sub: `${fmtWhen(a.at)} · ${a.provider}`, href: '/tools/appointments' });
    }
  }
  for (const med of state.medications.filter((m) => m.memberId === me.id)) {
    const missing = med.times.filter((tm) => !state.doseLogs.some((l) => l.medId === med.id && l.day === today && l.time === tm));
    if (missing.length) todos.push({ key: med.id, icon: 'medical', color: colors.sage, title: `${med.name} ${med.dose}`, sub: t('todo.dosesLeft', { count: missing.length }), href: '/tools/medications' });
  }
  for (const med of visibleMeds(state, me.id, mode === 'synced')) {
    if (med.refillDate && parseDay(med.refillDate) <= addDays(now, 5)) {
      todos.push({ key: `refill-${med.id}`, icon: 'refresh-circle', color: colors.sunrise, title: t('todo.refillDue', { med: med.name }), sub: t('todo.refillSub', { name: member(med.memberId)?.name, day: fmtDay(med.refillDate) }), href: '/tools/medications' });
    }
  }
  const duty = helper ? onDuty(state, now) : undefined;
  if (duty?.id === me.id && !state.outreach.some((o) => o.memberId === me.id && dayKey(new Date(o.sentAt)) === today)) {
    todos.push({ key: 'outreach', icon: 'chatbubbles', color: colors.bridge, title: ts('today.outreachDay', { name: lovedName }), sub: ts('today.outreachDaySub'), href: '/tools/outreach' });
  }
  if (me.role !== 'professional' && !state.checkIns.some((c) => c.memberId === me.id && c.day === today)) {
    todos.push({ key: 'checkin', icon: 'heart', color: colors.coral, title: t('todo.checkin'), sub: t('todo.checkinSub'), href: '/tools/check-in' });
  }

  const spent = moneyThisMonth(state, now);
  const cap = state.financeRules.monthlyCap;
  const latestWin = [...state.wins].sort((a, b) => b.at.localeCompare(a.at))[0];

  return (
    <Screen>
      <View style={{ gap: 2 }}>
        <Small>{state.familyName}</Small>
        <Text style={styles.greeting}>{t(`greeting.${greeting}`, { name: me.name })}</Text>
      </View>

      {r && counting ? (
        <LinearGradient colors={[colors.bridgeDeep, colors.bridge]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.hero}>
          <Row style={{ justifyContent: 'space-between' }}>
            <View>
              <Text style={styles.heroLabel}>{t('hero.label', { name: r.name.toUpperCase() })}</Text>
              <Row style={{ alignItems: 'flex-end', gap: 8 }}>
                <Text style={styles.heroNum}>{sober}</Text>
                <Text style={styles.heroUnit}>{t('hero.days', { count: sober })}</Text>
              </Row>
            </View>
            <Image source={require('../../assets/logo.png')} style={styles.bridgeIcon} accessibilityLabel="FamilyBridge" />
          </Row>
          <View style={{ gap: 6, marginTop: space(3) }}>
            <Progress value={(sober - prev) / (next - prev)} color={colors.sunrise} height={6} />
            <Text style={styles.heroSub}>{t('hero.toMilestone', { count: next - sober, next })}</Text>
          </View>
        </LinearGradient>
      ) : null}

      <FirstStepCard helper={helper} />
      <CoachingAfterSosOffer />

      {familyPendingHandoffs(state.care?.handoffs, state.care?.links).map((h) => (
        <HandoffReview key={h.id} h={h} compact />
      ))}

      {helper ? (
        <Pressable accessibilityRole="button" onPress={() => router.push('/tools/right-now')}>
          <Card style={{ flexDirection: 'row', alignItems: 'center', gap: space(3), borderColor: `${colors.coral}55`, backgroundColor: colors.coralSoft }}>
            <Ionicons name="flash" size={22} color={colors.coral} />
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={{ fontWeight: '800', fontSize: 16, color: colors.coral }}>{ts('today.rightNow')}</Text>
              <Small style={{ color: colors.ink }}>{ts('today.rightNowSub')}</Small>
            </View>
            <Ionicons name="chevron-forward" size={18} color={colors.coral} />
          </Card>
        </Pressable>
      ) : null}

      <InsightsCard />
      <ConsultOffer window={state.insights?.[0]?.data?.window.state} readAt={state.insights?.[0]?.createdAt} />

      <Card>
        <Row style={{ justifyContent: 'space-between', alignItems: 'flex-start' }}>
          <View style={{ flex: 1, gap: 2 }}>
            <Label>{t('unity.title')}</Label>
            <Small>{t('unity.sub')}</Small>
          </View>
          <Text style={[styles.score, { color: unity.score >= 75 ? colors.sage : unity.score >= 50 ? colors.sunrise : colors.coral }]}>{unity.score}</Text>
        </Row>
        <View style={{ gap: space(2.5), marginTop: space(3) }}>
          {unity.parts.map((p) => (
            <View key={p.key} style={{ gap: 4 }}>
              <Row style={{ justifyContent: 'space-between' }}>
                <Small style={{ color: colors.ink }}>{t(`unity.${p.key}`)}</Small>
                <Small style={{ fontWeight: '700', color: colors.ink }}>{pct(p.value)}</Small>
              </Row>
              <Progress value={p.value ?? 0} />
            </View>
          ))}
        </View>
      </Card>

      <Section title={t('forYou', { n: todos.length })}>
        {todos.length === 0 ? (
          <Card tint={colors.sageSoft}>
            <Row>
              <Ionicons name="checkmark-circle" size={22} color={colors.sage} />
              <Body>{t('caughtUp')}</Body>
            </Row>
          </Card>
        ) : (
          todos.map((todo) => (
            <Pressable key={todo.key} onPress={() => router.push(todo.href)}>
              <Card style={{ flexDirection: 'row', alignItems: 'center', gap: space(3) }}>
                <View style={[styles.todoIcon, { backgroundColor: `${todo.color}1F` }]}>
                  <Ionicons name={todo.icon} size={19} color={todo.color} />
                </View>
                <View style={{ flex: 1 }}>
                  <H2 style={{ fontSize: 15 }}>{todo.title}</H2>
                  <Small>{todo.sub}</Small>
                </View>
                <Ionicons name="chevron-forward" size={18} color={colors.muted} />
              </Card>
            </Pressable>
          ))
        )}
      </Section>

      <CareTeamCard />

      <Section title={t('quick.title')}>
        <View style={styles.quick}>
          {(
            [
              ['people', t('quick.logMeeting'), '/tools/meetings', colors.bridge],
              ['trophy', t('quick.shareWin'), '/tools/wins', colors.sunrise],
              ['hand-left', t('quick.askPause'), '/(tabs)/chat', colors.plum],
              helper ? ['hand-left', tt('today.askQuick'), '/tools/ask', colors.plum] : ['wallet', t('quick.moneyRequest'), '/tools/finances', colors.sage],
            ] as [IconName, string, Href, string][]
          ).map(([icon, label, href, color]) => (
            <Pressable key={href as string} onPress={() => router.push(href)} style={({ pressed }) => [styles.quickBtn, { opacity: pressed ? 0.7 : 1 }]}>
              <Ionicons name={icon} size={22} color={color} />
              <Text style={styles.quickText}>{label}</Text>
            </Pressable>
          ))}
        </View>
      </Section>

      <Section title={t('money.title')}>
        <Card>
          <Row style={{ justifyContent: 'space-between' }}>
            <Body>
              <Text style={{ fontWeight: '800' }}>{money(spent)}</Text> {t('money.ofLimit', { cap: money(cap) })}
            </Body>
            {state.financeRules.noCash ? <Pill text={t('money.noCash')} icon="ban" color={colors.coral} /> : null}
          </Row>
          <View style={{ marginTop: space(2) }}>
            <Progress value={cap ? spent / cap : 0} color={spent > cap ? colors.coral : colors.sage} />
          </View>
        </Card>
      </Section>

      {latestWin ? (
        <Section title={t('latestWin.title')} action={<Button small kind="ghost" title={t('common:actions.seeAll')} onPress={() => router.push('/tools/wins')} />}>
          <Card tint={colors.sunriseSoft}>
            <Row style={{ alignItems: 'flex-start' }}>
              <Avatar member={member(latestWin.memberId)} />
              <View style={{ flex: 1, gap: 2 }}>
                <Body>{latestWin.text}</Body>
                <Small>
                  {member(latestWin.memberId)?.name} · {relTime(latestWin.at)} · {t('latestWin.cheers', { count: latestWin.cheers.length })}
                </Small>
              </View>
            </Row>
          </Card>
        </Section>
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  greeting: { fontSize: 26, fontWeight: '800', color: colors.ink, letterSpacing: -0.5 },
  hero: { borderRadius: radius.lg, padding: space(5) },
  heroLabel: { color: 'rgba(255,255,255,0.75)', fontSize: 12, fontWeight: '800', letterSpacing: 1 },
  heroNum: { color: '#fff', fontSize: 52, fontWeight: '900', letterSpacing: -2, lineHeight: 58 },
  heroUnit: { color: 'rgba(255,255,255,0.85)', fontSize: 18, fontWeight: '700', marginBottom: 10 },
  heroSub: { color: 'rgba(255,255,255,0.85)', fontSize: 13, fontWeight: '600' },
  bridgeIcon: { width: 52, height: 52 },
  score: { fontSize: 40, fontWeight: '900', letterSpacing: -1 },
  todoIcon: { width: 38, height: 38, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  quick: { flexDirection: 'row', flexWrap: 'wrap', gap: space(3) },
  quickBtn: { flexGrow: 1, flexBasis: '45%', backgroundColor: colors.card, borderRadius: radius.md, borderWidth: 1, borderColor: colors.line, padding: space(4), gap: space(2) },
  quickText: { fontWeight: '700', color: colors.ink, fontSize: 14 },
});
