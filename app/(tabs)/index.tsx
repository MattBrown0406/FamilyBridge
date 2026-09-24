import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { router, type Href } from 'expo-router';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Avatar, Body, Button, Card, H2, type IconName, Label, Pill, Progress, Row, Screen, Section, Small } from '@/components/ui';
import { addDays, dayKey, daysBetween, fmtDay, fmtWhen, money, parseDay, relTime } from '@/lib/dates';
import { isApprover, milestone, moneyThisMonth, pct, recoveryMember, unityScore, visibleMeds } from '@/lib/scores';
import { useFamily } from '@/store/FamilyStore';
import { colors, radius, space } from '@/theme';

interface Todo {
  key: string;
  icon: IconName;
  color: string;
  title: string;
  sub: string;
  href: Href;
}

export default function Today() {
  const { state, me, member } = useFamily();
  const now = new Date();
  const today = dayKey(now);
  const r = recoveryMember(state);
  const sober = daysBetween(parseDay(state.recoveryStartDay), now);
  const { next, prev } = milestone(sober);
  const unity = unityScore(state, now);
  const hour = now.getHours();
  const greeting = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';

  const todos: Todo[] = [];
  if (isApprover(me) || !state.members.some((m) => isApprover(m) && m.userId)) {
    for (const p of state.pendingMembers ?? []) {
      todos.push({ key: `join-${p.id}`, icon: 'person-add', color: colors.sunrise, title: `${p.name} wants to join`, sub: 'Approve or decline in Family Members', href: '/tools/family' });
    }
  }
  for (const req of state.financeRequests) {
    if (req.status === 'pending' && isApprover(me) && req.requesterId !== me.id && !req.votes[me.id]) {
      todos.push({ key: req.id, icon: 'wallet', color: colors.sunrise, title: `${member(req.requesterId)?.name ?? 'Someone'} requested ${money(req.amount)}`, sub: req.purpose, href: '/tools/finances' });
    }
  }
  for (const b of state.boundaries) {
    if (me.role !== 'professional' && !b.agreements[me.id]) {
      todos.push({ key: b.id, icon: 'shield-checkmark', color: colors.plum, title: 'New boundary needs your answer', sub: `If ${b.ifText}…`, href: '/tools/boundaries' });
    }
  }
  for (const a of state.appointments) {
    const t = new Date(a.at);
    if (a.memberId === me.id && a.status === 'upcoming' && t < now) {
      todos.push({ key: a.id, icon: 'calendar', color: colors.coral, title: `Check in: ${a.title}`, sub: `Did you make it? ${fmtWhen(a.at)}`, href: '/tools/appointments' });
    } else if (a.memberId === me.id && a.status === 'upcoming' && dayKey(t) === today) {
      todos.push({ key: a.id, icon: 'calendar-outline', color: colors.bridge, title: a.title, sub: `${fmtWhen(a.at)} · ${a.provider}`, href: '/tools/appointments' });
    }
  }
  for (const med of state.medications.filter((m) => m.memberId === me.id)) {
    const missing = med.times.filter((t) => !state.doseLogs.some((l) => l.medId === med.id && l.day === today && l.time === t));
    if (missing.length) todos.push({ key: med.id, icon: 'medical', color: colors.sage, title: `${med.name} ${med.dose}`, sub: `${missing.length} dose${missing.length > 1 ? 's' : ''} left today`, href: '/tools/medications' });
  }
  for (const med of visibleMeds(state, me.id)) {
    if (med.refillDate && parseDay(med.refillDate) <= addDays(now, 5)) {
      todos.push({ key: `refill-${med.id}`, icon: 'refresh-circle', color: colors.sunrise, title: `${med.name} refill due`, sub: `${member(med.memberId)?.name}'s refill · ${fmtDay(med.refillDate)}`, href: '/tools/medications' });
    }
  }
  if (me.role !== 'professional' && !state.checkIns.some((c) => c.memberId === me.id && c.day === today)) {
    todos.push({ key: 'checkin', icon: 'heart', color: colors.coral, title: 'Daily check-in', sub: 'How are you doing today? 30 seconds.', href: '/tools/check-in' });
  }

  const spent = moneyThisMonth(state, now);
  const cap = state.financeRules.monthlyCap;
  const latestWin = [...state.wins].sort((a, b) => b.at.localeCompare(a.at))[0];

  return (
    <Screen>
      <View style={{ gap: 2 }}>
        <Small>{state.familyName}</Small>
        <Text style={styles.greeting}>
          {greeting}, {me.name}
        </Text>
      </View>

      {r ? (
        <LinearGradient colors={[colors.bridgeDeep, colors.bridge]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.hero}>
          <Row style={{ justifyContent: 'space-between' }}>
            <View>
              <Text style={styles.heroLabel}>{r.name.toUpperCase()}'S RECOVERY</Text>
              <Row style={{ alignItems: 'flex-end', gap: 8 }}>
                <Text style={styles.heroNum}>{sober}</Text>
                <Text style={styles.heroUnit}>days</Text>
              </Row>
            </View>
            <View style={styles.bridgeIcon}>
              <Ionicons name="trail-sign" size={26} color="#fff" />
            </View>
          </Row>
          <View style={{ gap: 6, marginTop: space(3) }}>
            <Progress value={(sober - prev) / (next - prev)} color={colors.sunrise} height={6} />
            <Text style={styles.heroSub}>
              {next - sober} days to the {next}-day milestone
            </Text>
          </View>
        </LinearGradient>
      ) : null}

      <Card>
        <Row style={{ justifyContent: 'space-between', alignItems: 'flex-start' }}>
          <View style={{ flex: 1, gap: 2 }}>
            <Label>Family unity score</Label>
            <Small>How the whole family is following through this week.</Small>
          </View>
          <Text style={[styles.score, { color: unity.score >= 75 ? colors.sage : unity.score >= 50 ? colors.sunrise : colors.coral }]}>{unity.score}</Text>
        </Row>
        <View style={{ gap: space(2.5), marginTop: space(3) }}>
          {unity.parts.map((p) => (
            <View key={p.key} style={{ gap: 4 }}>
              <Row style={{ justifyContent: 'space-between' }}>
                <Small style={{ color: colors.ink }}>{p.label}</Small>
                <Small style={{ fontWeight: '700', color: colors.ink }}>{pct(p.value)}</Small>
              </Row>
              <Progress value={p.value ?? 0} />
            </View>
          ))}
        </View>
      </Card>

      <Section title={`For you today · ${todos.length}`}>
        {todos.length === 0 ? (
          <Card tint={colors.sageSoft}>
            <Row>
              <Ionicons name="checkmark-circle" size={22} color={colors.sage} />
              <Body>You're all caught up. Nice work showing up.</Body>
            </Row>
          </Card>
        ) : (
          todos.map((t) => (
            <Pressable key={t.key} onPress={() => router.push(t.href)}>
              <Card style={{ flexDirection: 'row', alignItems: 'center', gap: space(3) }}>
                <View style={[styles.todoIcon, { backgroundColor: `${t.color}1F` }]}>
                  <Ionicons name={t.icon} size={19} color={t.color} />
                </View>
                <View style={{ flex: 1 }}>
                  <H2 style={{ fontSize: 15 }}>{t.title}</H2>
                  <Small>{t.sub}</Small>
                </View>
                <Ionicons name="chevron-forward" size={18} color={colors.muted} />
              </Card>
            </Pressable>
          ))
        )}
      </Section>

      <Section title="Quick actions">
        <View style={styles.quick}>
          {(
            [
              ['people', 'Log a meeting', '/tools/meetings', colors.bridge],
              ['trophy', 'Share a win', '/tools/wins', colors.sunrise],
              ['hand-left', 'Ask for a pause', '/(tabs)/chat', colors.plum],
              ['wallet', 'Money request', '/tools/finances', colors.sage],
            ] as [IconName, string, Href, string][]
          ).map(([icon, label, href, color]) => (
            <Pressable key={label} onPress={() => router.push(href)} style={({ pressed }) => [styles.quickBtn, { opacity: pressed ? 0.7 : 1 }]}>
              <Ionicons name={icon} size={22} color={color} />
              <Text style={styles.quickText}>{label}</Text>
            </Pressable>
          ))}
        </View>
      </Section>

      <Section title="This month's money">
        <Card>
          <Row style={{ justifyContent: 'space-between' }}>
            <Body>
              <Text style={{ fontWeight: '800' }}>{money(spent)}</Text> of {money(cap)} agreed limit
            </Body>
            {state.financeRules.noCash ? <Pill text="No cash" icon="ban" color={colors.coral} /> : null}
          </Row>
          <View style={{ marginTop: space(2) }}>
            <Progress value={cap ? spent / cap : 0} color={spent > cap ? colors.coral : colors.sage} />
          </View>
        </Card>
      </Section>

      {latestWin ? (
        <Section title="Latest win" action={<Button small kind="ghost" title="See all" onPress={() => router.push('/tools/wins')} />}>
          <Card tint={colors.sunriseSoft}>
            <Row style={{ alignItems: 'flex-start' }}>
              <Avatar member={member(latestWin.memberId)} />
              <View style={{ flex: 1, gap: 2 }}>
                <Body>{latestWin.text}</Body>
                <Small>
                  {member(latestWin.memberId)?.name} · {relTime(latestWin.at)} · {latestWin.cheers.length} cheers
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
  bridgeIcon: { width: 52, height: 52, borderRadius: 26, backgroundColor: 'rgba(255,255,255,0.15)', alignItems: 'center', justifyContent: 'center' },
  score: { fontSize: 40, fontWeight: '900', letterSpacing: -1 },
  todoIcon: { width: 38, height: 38, borderRadius: 12, alignItems: 'center', justifyContent: 'center' },
  quick: { flexDirection: 'row', flexWrap: 'wrap', gap: space(3) },
  quickBtn: { flexGrow: 1, flexBasis: '45%', backgroundColor: colors.card, borderRadius: radius.md, borderWidth: 1, borderColor: colors.line, padding: space(4), gap: space(2) },
  quickText: { fontWeight: '700', color: colors.ink, fontSize: 14 },
});
