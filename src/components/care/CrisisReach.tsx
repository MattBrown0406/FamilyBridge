import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, Platform, StyleSheet, Text, View } from 'react-native';
import { Body, Button, Card, Field, H2, Row, Small } from '@/components/ui';
import { dayKey, fmtDay } from '@/lib/dates';
import { orgName } from '@/lib/orgName';
import { urgentSendFailure } from '@/lib/errors';
import { uid } from '@/lib/id';
import { LIMITS, limitTyped, overLimit } from '@/lib/limits';
import { getCrisisPackage } from '@/lib/purchases';
import { useNow } from '@/lib/useNow';
import { useOnReturn } from '@/lib/useOnReturn';
import { HandoffReview } from '@/components/care/HandoffReview';
import { isLinkLive, serverNowMs } from '@/store/careMap';
import { useFamily } from '@/store/FamilyStore';
import type { CrisisLineStatus } from '@/store/useCare';
import { useCare } from '@/store/useCare';
import { colors, space } from '@/theme';

const openThread = (orgId: string) => router.push({ pathname: '/tools/professional/[orgId]', params: { orgId } });

/**
 * SOS → human help from inside the app.
 * - Connected to a professional: send them an urgent message.
 * - Not connected: start a 24-hour messaging session with FamilyBridge's crisis line (the founder).
 */
export function CrisisReach() {
  const { t } = useTranslation('crisis');
  const { mode, me, careUnread, refresh } = useFamily();
  const { care, sendUrgent, crisisStatus, startCrisis, buyExtraSession, creditPending, creditArrived, whenCreditKnown } = useCare();
  const [composeFor, setComposeFor] = useState<string | null>(null);
  const [text, setText] = useState('');
  const [sentTo, setSentTo] = useState<string | null>(null);
  // Why the urgent message didn't go (the respect filter, a lost connection), shown under it.
  const [sendFailed, setSendFailed] = useState<string | null>(null);
  // Each practice's urgent message being sent, with the id it keeps across retries: a retry after a send that timed out
  // but landed is then the same row (refused as a duplicate) and alerts that practice once, even after trying another
  // practice in between. A changed text is a new message.
  const pendingUrgent = useRef(new Map<string, { text: string; id: string }>());
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState<'plus' | 'notConfigured' | 'error' | 'unavailable' | 'pending' | 'started' | null>(null);
  const [status, setStatus] = useState<CrisisLineStatus | null>(null);
  // The store's own price: no buy button until it has loaded ('none' = not sold here, e.g. on the web).
  const [price, setPrice] = useState<string | null | 'none'>(null);
  // Paid, but the credit hasn't reached the server yet: offer to start the session, never a second purchase.
  const android = Platform.OS === 'android' && mode !== 'demo';
  const [awaitingCredit, setAwaitingCredit] = useState(() => !android && creditPending());
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => { mounted.current = false; };
  }, []);
  const [held, setHeld] = useState(false);
  const [retrying, setRetrying] = useState(false);
  const now = useNow();
  const starting = useRef(false);
  const statusRead = useRef(0);

  // Know up front whether this family has its included session (or a purchased one) left.
  useEffect(() => {
    let live = true;
    const read = ++statusRead.current;
    crisisStatus().then((st) => live && read === statusRead.current && setStatus(st)).catch(() => {
      if (android && live && read === statusRead.current) setStatus(null);
    });
    // Android can use server-confirmed credits. A legacy device marker cannot
    // identify a payer and must not be shown as proof of payment.
    if (android) return () => { live = false; };
    // A purchase from before the app was last closed.
    void whenCreditKnown().then(() => { if (live && creditPending()) setAwaitingCredit(true); });
    getCrisisPackage().then((p) => live && setPrice(p ? p.product.priceString : 'none')).catch(() => live && setPrice('none'));
    return () => {
      live = false;
    };
  }, [crisisStatus, android]);

  // The Help tab stays open behind the others for as long as the app runs, so what was read when it first showed can be
  // days old: the subscription has renewed since (a new included session), or a free session was given. Read again each
  // time the screen or the app comes back, so "Buy" isn't offered to a family with a session to use. Not while a
  // session is being started or bought (that sets the status itself), and only the latest read lands.
  const working = useRef(false);
  working.current = busy;
  useOnReturn(() => {
    if (working.current) return;
    const mine = ++statusRead.current;
    crisisStatus().then((st) => {
      if (mounted.current && mine === statusRead.current && !working.current) setStatus(st);
    }).catch(() => {
      if (android && mounted.current && mine === statusRead.current && !working.current) setStatus(null);
    });
    if (!android && creditPending()) setAwaitingCredit(true);
  });

  // While a purchase is on its way, keep checking until the credit shows up.
  useEffect(() => {
    if (!awaitingCredit) return;
    const id = setInterval(() => {
      if (!creditPending()) return setAwaitingCredit(false);
      crisisStatus()
        .then((st) => {
          setStatus(st);
          if (st.credits > 0) {
            creditArrived();
            setAwaitingCredit(false);
            setNote(null);
          }
        })
        .catch(() => {});
    }, 5000);
    return () => clearInterval(id);
  }, [awaitingCredit, crisisStatus, creditPending, creditArrived]);

  const live = care.links.filter((l) => isLinkLive(l, now));
  const ongoing = live.filter((l) => l.kind !== 'crisis');
  const crisis = live.find((l) => l.kind === 'crisis');
  // A session that started while offline: once its link is read the card shows it as open, so the note has done its job
  // (and must not come back when that session later ends). Checked on both: the link can be read before the note is
  // set (the quiet read brought it in, then the org lookup failed).
  const crisisId = crisis?.id;
  useEffect(() => {
    if (crisisId && note === 'started') setNote(null);
  }, [crisisId, note]);
  const practiceName = (id: string) => orgName(care.orgs.find((o) => o.id === id));
  const leadName = (id: string) => {
    const l = live.find((x) => x.orgId === id);
    return care.staff.find((s) => s.id === l?.leadStaffId)?.name ?? practiceName(id);
  };

  // 0) The account couldn't be loaded (offline): no message or session can go out, and the store's offline answers are
  // the demo's, so nothing here would be real. Say so quietly; the phone lines above still work.
  if (mode === 'offline') {
    return (
      <Card tint={colors.plumSoft} style={styles.card}>
        <Small style={{ color: colors.ink }}>{t('sos.offline')}</Small>
      </Card>
    );
  }

  // The family's care connections couldn't be read: not "no professional", and no purchase on the strength of that.
  if (careUnread) {
    return (
      <Card tint={colors.plumSoft} style={styles.card}>
        <Small style={{ color: colors.ink }}>{t('sos.careUnread')}</Small>
        <Button small kind="secondary" icon="refresh" disabled={retrying} title={retrying ? t('common:actions.oneMoment') : t('common:actions.tryAgain')} onPress={() => { setRetrying(true); void refresh().catch(() => {}).finally(() => setRetrying(false)); }} />
      </Card>
    );
  }

  // 1) Families working with a professional: one tap to reach them, marked urgent.
  if (ongoing.length) {
    return (
      <Card tint={colors.bridgeSoft} style={styles.card}>
        <Row>
          <Ionicons name="briefcase" size={20} color={colors.bridgeDeep} />
          <H2 style={{ flex: 1, fontSize: 16 }}>{t('sos.careTeamTitle')}</H2>
        </Row>
        {ongoing.map((l) =>
          composeFor === l.orgId ? (
            <View key={l.id} style={{ gap: space(2) }}>
              <Field value={text} onChangeText={(v) => setText(limitTyped(text, v, LIMITS.message))} multiline accessibilityLabel={t('sos.messageLabel')} />
              <Small>{t(me?.role === 'recovery' ? 'sos.familyCanRead' : 'sos.urgentPrivate')}</Small>
              <Row style={{ flexWrap: 'wrap', gap: 8 }}>
                <Button
                  icon="alert-circle"
                  kind="danger"
                  title={busy ? t('common:actions.oneMoment') : t('sos.sendUrgent')}
                  disabled={busy || !text.trim()}
                  onPress={async () => {
                    const body = text.trim();
                    // Over the database's 4000 characters: keep the text and say so (not "check your connection").
                    if (overLimit(body, LIMITS.message)) return setSendFailed(t('common:errors.tooLong', { max: LIMITS.message }));
                    // No respect-filter check here: an urgent message from family often has to quote the threat
                    // ("he says he'll kill her"), and the server lets urgent family messages through the filter. If
                    // the server still refuses it, urgentSendFailure says so and points to Call 911.
                    setBusy(true);
                    setSendFailed(null);
                    const p = pendingUrgent.current.get(l.orgId);
                    const id = p && p.text === body ? p.id : uid();
                    pendingUrgent.current.set(l.orgId, { text: body, id });
                    // "Sent" only once the server has it — that's when the practice is alerted.
                    const failure = await sendUrgent(l.orgId, body, id).then(
                      (ok) => (ok ? null : t('sos.sendFailed')),
                      (e: unknown) => urgentSendFailure(e instanceof Error ? e.message : null),
                    );
                    setBusy(false);
                    if (failure) return setSendFailed(failure);
                    if (pendingUrgent.current.get(l.orgId)?.id === id) pendingUrgent.current.delete(l.orgId);
                    setComposeFor(null);
                    setSentTo(l.orgId);
                  }}
                />
                <Button kind="ghost" title={t('common:actions.cancel')} onPress={() => setComposeFor(null)} />
              </Row>
              {sendFailed ? <Small style={{ color: colors.coralDeep }}>{sendFailed}</Small> : null}
            </View>
          ) : sentTo === l.orgId ? (
            <View key={l.id} style={{ gap: space(2) }}>
              <Row>
                <Ionicons name="checkmark-circle" size={20} color={colors.sage} />
                <Body style={{ flex: 1 }}>{t('sos.sent', { name: practiceName(l.orgId) })}</Body>
              </Row>
              <Button kind="secondary" icon="chatbubbles" title={t('sos.openConversation')} onPress={() => openThread(l.orgId)} />
            </View>
          ) : (
            <Button
              key={l.id}
              icon="chatbubble-ellipses"
              title={t('sos.messageLead', { name: leadName(l.orgId) })}
              onPress={() => {
                setText(t('sos.urgentDefault'));
                setSendFailed(null);
                setComposeFor(l.orgId);
              }}
            />
          ),
        )}
        <Small style={{ color: colors.ink }}>{t('sos.careTeamNote', { name: practiceName(ongoing[0].orgId) })}</Small>
      </Card>
    );
  }

  // 2) A 24-hour crisis session is already open.
  if (crisis) {
    const hours = Math.max(1, Math.ceil((new Date(crisis.expiresAt ?? 0).getTime() - serverNowMs(now)) / 3600e3));
    return (
      <Card tint={colors.plumSoft} style={styles.card}>
        <Row>
          <Ionicons name="time" size={20} color={colors.plum} />
          <H2 style={{ flex: 1, fontSize: 16 }}>{t('sos.sessionOpen', { count: hours })}</H2>
        </Row>
        <Small style={{ color: colors.ink }}>{t('sos.sessionOpenBody')}</Small>
        {me?.role === 'recovery' ? <Small style={{ color: colors.ink }}>{t('sos.familyCanRead')}</Small> : null}
        <Button icon="chatbubbles" title={t('sos.openConversation')} onPress={() => openThread(crisis.orgId)} />
        {(care.handoffs ?? []).filter((h) => h.kind === 'invite' && h.status === 'pending' && h.toOrgId === crisis.orgId).map((h) => (
          <HandoffReview key={h.id} h={h} quietRead />
        ))}
      </Card>
    );
  }

  // 3) No professional: the founder's 24-hour crisis messaging session.
  const begin = async () => {
    if (!mounted.current || starting.current || (android && working.current)) return;
    starting.current = true;
    statusRead.current++;
    setBusy(true);
    setNote(null);
    try {
      const st = await crisisStatus();
      if (!mounted.current) return;
      setStatus(st);
      if (android && (!st || !st.configured || !(st.includedRemaining > 0 || st.credits > 0))) {
        // An allowance can disappear between initial display and a tap.
        // Refresh the card without initiating anything on stale authority.
        return;
      }
      if (!st.configured) {
        setNote('notConfigured');
      } else if (st.requiresPlus && !st.premium && st.includedRemaining < 1 && st.credits < 1) {
        // A session already paid for is used whatever the family's Plus says (start_crisis_session, 20261202000700).
        setNote('plus');
      } else {
        const r = await startCrisis();
        if (!mounted.current) return;
        if (r.orgId) {
          creditArrived();
          setAwaitingCredit(false);
          openThread(r.orgId);
        } else if (r.started) {
          // Started, but the connection dropped before it could be opened: not an error.
          creditArrived();
          setAwaitingCredit(false);
          setNote('started');
        } else if (r.error === 'purchase-required') {
          setStatus({ ...st, includedRemaining: 0, credits: 0 });
          // Paid a moment ago: the credit is still on its way, and buying again would charge twice.
          if (!android && creditPending()) {
            setAwaitingCredit(true);
            setNote('pending');
          }
        } else setNote(r.error === 'plus-required' ? 'plus' : r.error === 'not-configured' ? 'notConfigured' : 'error');
      }
    } catch {
      setNote('error');
    } finally {
      starting.current = false;
      setBusy(false);
    }
  };

  const buyAndStart = async () => {
    if (android || !mounted.current) return;
    setBusy(true);
    setNote(null);
    const r = await buyExtraSession();
    if (!mounted.current) return;
    if (r === 'covered') {
      // The family has a session to use after all (this screen's count was out of date): nothing was bought. Start
      // it, which reads the count again.
      await begin();
      return;
    }
    if (r === 'ok') {
      // The credit is on the server. If the next read fails, this screen still offers to start, never to buy again; the
      // purchase counts as still on its way until a session opens.
      setStatus((s) => (s ? { ...s, credits: Math.max(s.credits, 1) } : s));
      await begin();
      return;
    }
    setBusy(false);
    if (r === 'unavailable') setNote('unavailable');
    else if (r === 'pending' || r === 'held') {
      setHeld(r === 'held');
      setAwaitingCredit(true);
      setNote('pending');
    } else if (r !== 'cancelled') setNote('error');
  };

  // On an iPhone a session is sold here, so a store that can't answer is a failure to retry, not "buy it in the app".
  const native = Platform.OS !== 'web';
  const retryPrice = () => {
    setNote(null);
    setPrice(null);
    getCrisisPackage().then((p) => setPrice(p ? p.product.priceString : 'none')).catch(() => setPrice('none'));
  };
  const needsPurchase = !!status && status.configured && status.includedRemaining < 1 && status.credits < 1;
  // The admin setting makes the session a Plus benefit: free families can't buy one either.
  const plusOnly = !!status && status.requiresPlus && !status.premium;
  const renews = status?.cycleEndsAt ? fmtDay(dayKey(new Date(status.cycleEndsAt))) : null;
  // Real purchases show the store's price; the offline demo has no store.
  const buyTitle = mode === 'demo' ? t('sos.buyButtonNoPrice') : price && price !== 'none' ? t('sos.buyButton', { price }) : null;

  return (
    <Card tint={colors.plumSoft} style={styles.card}>
      <Row>
        <Ionicons name="person-circle" size={22} color={colors.plum} />
        <Text style={styles.title}>{t('sos.founderTitle')}</Text>
      </Row>
      <Body>{t('sos.founderBody')}</Body>
      {me?.role === 'recovery' ? <Small style={{ color: colors.ink }}>{t('sos.familyCanRead')}</Small> : null}
      {android && (!status?.configured || needsPurchase) ? (
        <View style={{ gap: space(2) }}>
          <Small>{t(!status ? 'sos.androidUnknown' : !status.configured ? 'sos.notConfigured' : 'sos.androidUnavailable')}</Small>
          <Button small kind="secondary" icon="refresh" title={t('sos.androidRefresh')} disabled={busy} onPress={() => {
            if (!mounted.current || working.current) return;
            working.current = true;
            const read = ++statusRead.current;
            setBusy(true);
            setNote(null);
            void crisisStatus()
              .then((st) => { if (mounted.current && read === statusRead.current) setStatus(st); })
              .catch(() => { if (mounted.current && read === statusRead.current) { setStatus(null); setNote('error'); } })
              .finally(() => { working.current = false; setBusy(false); });
          }} />
        </View>
      ) : needsPurchase && awaitingCredit ? (
        <View style={{ gap: space(2) }}>
          <Button icon="chatbubbles" title={busy ? t('common:actions.oneMoment') : t('sos.founderButton')} disabled={busy} onPress={begin} />
          <Small style={{ color: colors.ink }}>{t(held ? 'sos.purchaseHeld' : 'sos.purchasePending')}</Small>
        </View>
      ) : needsPurchase && plusOnly ? (
        <View style={{ gap: 6 }}>
          <Small style={{ color: colors.ink }}>{t('sos.plusNeeded')}</Small>
          <Button small kind="secondary" icon="star" title={t('sos.seePlus')} onPress={() => router.push('/tools/subscription')} />
        </View>
      ) : needsPurchase ? (
        <View style={{ gap: space(2) }}>
          <Small style={{ color: colors.ink }}>
            {!status.premium ? t('sos.notIncluded') : renews ? t('sos.usedIncluded', { date: renews }) : t('sos.usedIncludedNoDate')}
          </Small>
          {buyTitle ? (
            <>
              <Button icon="card" title={busy ? t('common:actions.oneMoment') : buyTitle} disabled={busy} onPress={buyAndStart} />
              <Small>{t('sos.buyFine')}</Small>
            </>
          ) : price === null ? (
            <ActivityIndicator color={colors.plum} />
          ) : native ? (
            <View style={{ gap: space(2) }}>
              <Small style={{ color: colors.ink }}>{t('sos.packageFailed')}</Small>
              <Button small kind="secondary" icon="refresh" title={t('common:actions.tryAgain')} onPress={retryPrice} />
            </View>
          ) : (
            <Small style={{ color: colors.ink }}>{t('sos.purchaseUnavailable')}</Small>
          )}
          {!status.premium ? <Button small kind="secondary" icon="star" title={t('sos.seePlus')} onPress={() => router.push('/tools/subscription')} /> : null}
        </View>
      ) : (
        <View style={{ gap: space(2) }}>
          <Button icon="chatbubbles" title={busy ? t('common:actions.oneMoment') : t('sos.founderButton')} disabled={busy} onPress={begin} />
          {status && status.includedRemaining < 1 && status.credits > 0 ? (
            <Small style={{ color: colors.ink }}>{t('sos.usesCredit', { count: status.credits })}</Small>
          ) : (
            status?.premium === false ? null : <Small style={{ color: colors.ink }}>{t('sos.includedNote')}</Small>
          )}
        </View>
      )}
      {note === 'plus' && !(needsPurchase && plusOnly) ? (
        <View style={{ gap: 6 }}>
          <Small style={{ color: colors.ink }}>{t('sos.plusNeeded')}</Small>
          <Button small kind="secondary" icon="star" title={t('sos.seePlus')} onPress={() => router.push('/tools/subscription')} />
        </View>
      ) : null}
      {note === 'notConfigured' ? <Small style={{ color: colors.coralDeep }}>{t('sos.notConfigured')}</Small> : null}
      {note === 'unavailable' ? <Small style={{ color: colors.coralDeep }}>{native ? t('sos.packageFailed') : t('sos.purchaseUnavailable')}</Small> : null}
      {!android && note === 'pending' && !(needsPurchase && awaitingCredit) ? <Small style={{ color: colors.ink }}>{t(held ? 'sos.purchaseHeld' : 'sos.purchasePending')}</Small> : null}
      {note === 'started' ? <Small style={{ color: colors.ink }}>{t('sos.startedOffline')}</Small> : null}
      {note === 'error' ? <Small style={{ color: colors.coralDeep }}>{t('sos.error')}</Small> : null}
      <Small>{t('sos.founderFine')}</Small>
    </Card>
  );
}

const styles = StyleSheet.create({
  card: { gap: space(3), marginTop: space(2) },
  title: { flex: 1, fontSize: 17, fontWeight: '800', color: colors.ink },
});
