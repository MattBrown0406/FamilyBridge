import { Ionicons } from '@expo/vector-icons';
import * as Speech from 'expo-speech';
import { router, useFocusEffect, type Href } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { HandoffReview } from '@/components/care/HandoffReview';
import { callNumber } from '@/components/callNumber';
import { useEasyView } from '@/components/EasyView';
import { FirstStepCard } from '@/components/FirstStepCard';
import { IntakePrompt } from '@/components/intake/IntakeParts';
import { InviteNextCard } from '@/components/InviteNextCard';
import { FamilyPlanEnded } from '@/components/plan/PlanNotices';
import { FirstRunCard } from '@/components/today/FirstRunCard';
import { AuthorizationPrompt } from '@/components/reports/ReportParts';
import { StartDetailsCard, useStartDetails } from '@/components/StartDetailsCard';
import { Screen } from '@/components/ui';
import { readChatSeen, unreadCount } from '@/lib/chatSeen';
import { money } from '@/lib/dates';
import { bestVoice } from '@/lib/earCue';
import { easyStatus, type EasyStatusLine } from '@/lib/easyStatus';
import { callableContacts } from '@/lib/easyView';
import { familyPendingHandoffs } from '@/lib/handoffs';
import { waitingFor } from '@/lib/locationRules';
import { serverNowMs } from '@/lib/serverClock';
import { canManageFamily, moneyApprovers, recoveryMember } from '@/lib/scores';
import { myMoneyLock, receiptsToLookAt, requesterMustAct } from '@/lib/moneyTypes';
import { useFamily } from '@/store/FamilyStore';
import { colors, radius, space } from '@/theme';
import type { IconName } from '@/components/ui';

/** The phone can read aloud: an iPhone or iPad, or a browser with speech (else the button isn't shown). */
const canRead = Platform.OS !== 'web' || (typeof globalThis !== 'undefined' && 'speechSynthesis' in globalThis);

type Big = { key: string; icon: IconName; title: string; sub?: string; badge?: string; href?: Href; onPress?: () => void; danger?: boolean };

/**
 * Easy view's Home: a simplified Today. A greeting, "Read to me", how the loved one is doing (helpers only, from what
 * Today already works out), four big buttons, and a plain way back to the full app. Nothing here is new data.
 * What Today must never skip shows here too, under the same conditions as on Today: a practice's request waiting for an
 * answer (intake, a report authorization), that the practice's plan ended (and Family Plus with it), and a new family's
 * invite link, its two questions and its first step (connecting the practice whose code was given at setup).
 */
export function EasyHome() {
  const { t, i18n } = useTranslation('easy');
  const { state, me, member, mode } = useFamily();
  const easy = useEasyView();
  const helper = me.role !== 'recovery' && me.role !== 'professional';
  const loved = recoveryMember(state);
  const lovedName = loved?.name?.split(' ')[0] || t('together:lovedOne');
  const firstName = me.name?.split(' ')[0] ?? '';
  const hour = new Date().getHours();
  const greeting = t(`greeting.${hour < 12 ? 'morning' : hour < 17 ? 'afternoon' : 'evening'}`, { name: firstName });

  const [callOpen, setCallOpen] = useState(false);
  const [reading, setReading] = useState(false);
  const [switching, setSwitching] = useState(false);
  const [seenAt, setSeenAt] = useState<string | null>(null);
  const details = useStartDetails(helper);
  const live = useRef(true);
  // Each reading has its own number: a reading stopped (or Home left) while the voice was being found never speaks.
  const readNo = useRef(0);
  const hush = () => {
    readNo.current += 1;
    if (canRead) Speech.stop();
    if (live.current) setReading(false);
  };
  useEffect(() => () => {
    live.current = false;
    readNo.current += 1;
    if (canRead) Speech.stop();
  }, []);
  // Read again whenever Home shows: the chat may have been opened meanwhile. Leaving Home (another tab, a screen on
  // top) stops the reading: tabs keep Home open underneath.
  useFocusEffect(
    useCallback(() => {
      void readChatSeen(state.familyId, me.id).then((v) => live.current && setSeenAt(v));
      return hush;
    }, [state.familyId, me.id]), // eslint-disable-line react-hooks/exhaustive-deps
  );
  const go = (href: Href) => {
    hush();
    router.push(href);
  };
  const unread = unreadCount(state.chat, me.id, seenAt);

  const statusLine = (l: EasyStatusLine) =>
    l.key === 'trend' ? t(`status.trend.${l.trend}`) : l.key === 'days' ? t('status.days', { count: l.count, name: lovedName }) : t(`status.${l.key}`, { name: lovedName });
  const status = helper && loved ? easyStatus(state, new Date()).map(statusLine) : [];

  // What waits for this person's answer, as on Today: someone asking to join (for whoever can approve), and a money
  // request waiting for their vote. Each opens the screen where it is answered.
  const joining: Big[] = canManageFamily(me, state.members, mode === 'demo')
    ? (state.pendingMembers ?? []).map((p) => ({ key: `join-${p.id}`, icon: 'person-add', title: t('buttons.wantsToJoin', { name: p.name }), sub: t('buttons.wantsToJoinSub'), href: '/tools/family' }))
    : [];
  // Someone asked where this person is, and an answer to what they asked (for two hours), as on Today (by the server's
  // clock: the one a request lapses by).
  const serverNow = serverNowMs(Date.now());
  const located: Big[] = [
    ...waitingFor(state, me.id, serverNow).map((req) => ({ key: `where-${req.id}`, icon: 'location', title: t('location:today.asked', { name: member(req.requesterId)?.name ?? t('location:someone') }), sub: t('location:today.askedSub'), href: '/tools/location' }) as Big),
    ...state.locationRequests
      .filter((req) => req.requesterId === me.id && req.status === 'shared' && !!req.respondedAt && serverNow - new Date(req.respondedAt).getTime() < 2 * 3600e3)
      .map((req) => ({ key: `answered-${req.id}`, icon: 'location', title: t('location:today.answered', { name: member(req.targetId)?.name ?? t('location:someone') }), sub: t('location:today.answeredSub'), href: '/tools/location' }) as Big),
  ];
  const canVote = moneyApprovers(state.members, mode !== 'synced').some((m) => m.id === me.id);
  const votes: Big[] = canVote
    ? state.financeRequests
        .filter((r) => r.status === 'pending' && r.requesterId !== me.id && !r.votes[me.id])
        .map((r) => ({ key: `vote-${r.id}`, icon: 'wallet', title: t('buttons.moneyVote', { name: member(r.requesterId)?.name ?? t('buttons.someone'), amount: money(r.amount) }), sub: t('buttons.moneyVoteSub'), href: '/tools/finances' }))
    : [];

  // Receipts (proof for money requests), as on Today: one waiting for this person to look at it (they decide and didn't
  // ask), and this person's own receipt that keeps them from asking again. Titles only (read aloud too): never what the
  // money was for, nor what is on the file.
  const approverIds = moneyApprovers(state.members, mode !== 'synced').map((m) => m.id);
  const receipts: Big[] = receiptsToLookAt(state.financeRequests, me.id, approverIds, state.financeRules).map((r) => ({
    key: `receipt-${r.id}`, icon: 'receipt', title: t('buttons.receiptLook', { name: member(r.requesterId)?.name ?? t('buttons.someone') }), sub: t('buttons.receiptLookSub'), href: '/tools/finances',
  }));
  const owed = myMoneyLock(state.financeRequests, me.id, state.members, approverIds, state.financeRules);
  const myReceipt: Big[] = owed
    ? [requesterMustAct(owed)
        ? { key: 'my-receipt', icon: 'camera', title: t('buttons.sendReceipt', { amount: money(owed.amount) }), sub: t('buttons.sendReceiptSub'), href: '/tools/finances' }
        : { key: 'my-receipt', icon: 'hourglass', title: t('buttons.receiptWaiting'), sub: t('buttons.receiptWaitingSub'), href: '/tools/finances' }]
    : [];

  const contacts = callableContacts(state.careTeam);
  const everyday: Big[] = helper
    ? [
        { key: 'asked', icon: 'hand-left', title: t('buttons.asked', { name: lovedName }), sub: t('buttons.askedSub'), href: '/tools/ask' },
        { key: 'message', icon: 'chatbubbles', title: t('buttons.message'), badge: unread ? t('buttons.unread', { count: unread }) : undefined, href: '/chat' },
        ...(contacts.length ? [{ key: 'call', icon: 'call', title: t('buttons.call'), sub: t('buttons.callSub'), onPress: () => setCallOpen((o) => !o) } as Big] : []),
        { key: 'help', icon: 'medkit', title: t('buttons.help'), sub: t('buttons.helpSub'), href: '/tools/crisis', danger: true },
      ]
    : [
        ...(me.role === 'recovery'
          ? [
              { key: 'checkIn', icon: 'heart', title: t('buttons.checkIn'), sub: t('buttons.checkInSub'), href: '/tools/check-in' } as Big,
              { key: 'meetings', icon: 'people', title: t('buttons.meetings'), sub: t('buttons.meetingsSub'), href: '/tools/meetings' } as Big,
              { key: 'money', icon: 'wallet', title: t('buttons.money'), sub: t('buttons.moneySub'), href: '/tools/finances' } as Big,
            ]
          : []),
        { key: 'message', icon: 'chatbubbles', title: t('buttons.message'), badge: unread ? t('buttons.unread', { count: unread }) : undefined, href: '/chat' },
        { key: 'help', icon: 'medkit', title: t('buttons.help'), sub: t('buttons.helpSub'), href: '/tools/crisis', danger: true },
      ];
  const buttons = [...located, ...joining, ...myReceipt, ...receipts, ...votes, ...everyday];

  const read = async () => {
    if (reading) return hush();
    const lang = i18n.language === 'es' ? 'es' : 'en';
    const text = [greeting, ...(status.length ? [t('status.title', { name: lovedName }), ...status] : []), t('readButtons'), ...buttons.map((b) => b.title)].join('. ');
    const mine = ++readNo.current;
    setReading(true);
    const voice = await bestVoice(lang).catch(() => undefined);
    if (!live.current || mine !== readNo.current) return;
    Speech.stop();
    const done = () => {
      if (live.current && mine === readNo.current) setReading(false);
    };
    Speech.speak(text, { language: lang === 'es' ? 'es-US' : 'en-US', voice, rate: 0.9, onDone: done, onStopped: done, onError: done });
  };

  const fullApp = async () => {
    if (switching) return;
    setSwitching(true);
    hush();
    await easy.set(false);
    if (live.current) setSwitching(false);
  };

  return (
    <Screen>
      <View style={{ gap: space(1) }}>
        <Text style={styles.family}>{state.familyName}</Text>
        <Text accessibilityRole="header" style={styles.greeting}>
          {greeting}
        </Text>
      </View>

      {/* A practice's request waiting for this person's answer (each shows only to whom it is for, as on Today). */}
      <IntakePrompt />
      <AuthorizationPrompt />
      {/* The practice that paid for the family's plan let it end: said here as on Today (never to the person in recovery). */}
      <FamilyPlanEnded state={state} isRecovery={me.role === 'recovery'} />

      {canRead ? (
        <Pressable accessibilityRole="button" onPress={() => void read()} style={({ pressed }) => [styles.read, pressed && { opacity: 0.8 }]}>
          <Ionicons name={reading ? 'stop-circle' : 'volume-high'} size={26} color={colors.bridgeDeep} />
          <Text style={styles.readText}>{reading ? t('stopReading') : t('readToMe')}</Text>
        </Pressable>
      ) : null}

      {status.length ? (
        <View style={styles.status}>
          <Text accessibilityRole="header" style={styles.statusTitle}>
            {t('status.title', { name: lovedName })}
          </Text>
          {status.map((line) => (
            <Text key={line} style={styles.statusText}>
              {line}
            </Text>
          ))}
        </View>
      ) : null}

      {/* A family just started here: the words and plan for what they said is happening (their own words can go to the
          Coach from it), the invite link, where things are, then the first step (as on Today). */}
      <FirstRunCard />
      <InviteNextCard />
      {details.pending ? <StartDetailsCard onDone={details.finish} /> : null}
      <FirstStepCard helper={helper} hold={details.pending} />
      {/* A practice's referral or invitation waiting for the family's review (as on Today). */}
      {familyPendingHandoffs(state.care?.handoffs, state.care?.links).map((h) => (
        <HandoffReview key={h.id} h={h} compact />
      ))}

      <View style={{ gap: space(3), marginTop: space(2) }}>
        {buttons.map((b) => (
          <View key={b.key} style={{ gap: space(2) }}>
            <Pressable
              accessibilityRole="button"
              aria-expanded={b.key === 'call' ? callOpen : undefined}
              onPress={() => (b.onPress ? b.onPress() : b.href && go(b.href))}
              style={({ pressed }) => [styles.big, b.danger && styles.bigDanger, pressed && { opacity: 0.85 }]}
            >
              <Ionicons name={b.icon} size={30} color={b.danger ? '#fff' : colors.bridgeDeep} />
              <View style={{ flex: 1, gap: 2 }}>
                <Text style={[styles.bigTitle, b.danger && { color: '#fff' }]}>{b.title}</Text>
                {b.sub ? <Text style={[styles.bigSub, b.danger && { color: '#fff' }]}>{b.sub}</Text> : null}
              </View>
              {b.badge ? (
                <View style={styles.badge}>
                  <Text style={styles.badgeText}>{b.badge}</Text>
                </View>
              ) : null}
              <Ionicons name={b.key === 'call' ? (callOpen ? 'chevron-up' : 'chevron-down') : 'chevron-forward'} size={24} color={b.danger ? '#fff' : colors.muted} />
            </Pressable>
            {b.key === 'call' && callOpen
              ? contacts.map((c) => (
                  <Pressable key={c.id} accessibilityRole="button" onPress={() => {
                      hush();
                      callNumber(c.phone ?? '');
                    }} style={({ pressed }) => [styles.call, pressed && { opacity: 0.85 }]}>
                    <Ionicons name="call" size={26} color="#fff" />
                    <View style={{ flex: 1, gap: 2 }}>
                      <Text style={styles.callTitle}>{t('buttons.callPerson', { name: c.name })}</Text>
                      {c.role ? <Text style={styles.callSub}>{c.role}</Text> : null}
                    </View>
                  </Pressable>
                ))
              : null}
          </View>
        ))}
      </View>

      <View style={{ gap: space(3), marginTop: space(6) }}>
        <Pressable accessibilityRole="button" onPress={() => go('/tools/family')} style={({ pressed }) => [styles.plain, pressed && { opacity: 0.8 }]}>
          <Ionicons name="settings-outline" size={24} color={colors.bridgeDeep} />
          <Text style={styles.plainText}>{t('settingsLink')}</Text>
        </Pressable>
        {/* Easy view has no Tools tab: a practice's code is entered here (what the invite card and practices' messages say). */}
        <Pressable accessibilityRole="button" onPress={() => go('/tools/professionals')} style={({ pressed }) => [styles.plain, pressed && { opacity: 0.8 }]}>
          <Ionicons name="briefcase-outline" size={24} color={colors.bridgeDeep} />
          <Text style={styles.plainText}>{t('careTeam:title')}</Text>
        </Pressable>
        <Pressable accessibilityRole="button" disabled={switching} onPress={() => void fullApp()} style={({ pressed }) => [styles.plain, pressed && { opacity: 0.8 }]}>
          <Ionicons name="apps-outline" size={24} color={colors.bridgeDeep} />
          <Text style={styles.plainText}>{t('fullApp')}</Text>
        </Pressable>
        <Text style={styles.note}>{t('fullAppNote')}</Text>
      </View>
    </Screen>
  );
}

const styles = StyleSheet.create({
  family: { fontSize: 17, color: colors.muted, fontWeight: '600' },
  greeting: { fontSize: 32, fontWeight: '800', color: colors.ink, letterSpacing: -0.5 },
  read: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: space(3), minHeight: 64, borderRadius: radius.pill, backgroundColor: colors.bridgeSoft, paddingHorizontal: space(5), paddingVertical: space(3) },
  readText: { fontSize: 20, fontWeight: '800', color: colors.bridgeDeep },
  status: { gap: space(2), backgroundColor: colors.card, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.line, padding: space(5) },
  statusTitle: { fontSize: 22, fontWeight: '800', color: colors.ink },
  statusText: { fontSize: 20, lineHeight: 28, color: colors.ink },
  big: { flexDirection: 'row', alignItems: 'center', gap: space(4), minHeight: 76, borderRadius: radius.lg, borderWidth: 2, borderColor: colors.line, backgroundColor: colors.card, paddingHorizontal: space(5), paddingVertical: space(4) },
  bigDanger: { backgroundColor: colors.coralDeep, borderColor: colors.coralDeep },
  bigTitle: { fontSize: 21, fontWeight: '800', color: colors.ink },
  bigSub: { fontSize: 17, lineHeight: 23, color: colors.muted },
  badge: { backgroundColor: colors.coralDeep, borderRadius: radius.pill, paddingHorizontal: 10, paddingVertical: 4 },
  badgeText: { color: '#fff', fontWeight: '800', fontSize: 17 },
  call: { flexDirection: 'row', alignItems: 'center', gap: space(4), minHeight: 68, marginLeft: space(4), borderRadius: radius.lg, backgroundColor: colors.bridgeDeep, paddingHorizontal: space(5), paddingVertical: space(3) },
  callTitle: { fontSize: 20, fontWeight: '800', color: '#fff' },
  callSub: { fontSize: 17, color: 'rgba(255,255,255,0.9)' },
  plain: { flexDirection: 'row', alignItems: 'center', gap: space(3), minHeight: 64, borderRadius: radius.lg, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.card, paddingHorizontal: space(5) },
  plainText: { fontSize: 19, fontWeight: '700', color: colors.bridgeDeep },
  note: { fontSize: 17, lineHeight: 24, color: colors.muted, textAlign: 'center' },
});
