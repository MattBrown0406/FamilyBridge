import { Stack, router, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, Linking, Platform, Text, View } from 'react-native';
import type { PurchasesStoreProduct } from 'react-native-purchases';
import { Body, Button, Card, Chips, H2, Intro, Label, Row, Screen, Small } from '@/components/ui';
import { dayKey, fmtDay } from '@/lib/dates';
import { PRIVACY_URL, TERMS_URL } from '@/lib/legal';
import { billingPhase, graceLine, oldPlanRenews, renewsOnSquare } from '@/lib/billingPhase';
import { billingStatus, cancelRenewal, settleAppStorePlan, startCheckout, type PracticeBillingStatus } from '@/lib/practiceBilling';
import { buyStoreProduct, getPracticeProducts, PRACTICE_PRODUCTS, purchasesAvailable, restorePracticePlan, isPaymentPending } from '@/lib/purchases';
import { useFamily } from '@/store/FamilyStore';
import { usePro } from '@/store/ProStore';
import { colors, space } from '@/theme';
import { ProNotLoaded } from '@/components/pro/ProNotLoaded';
import { BILLING_PERIODS, PERIOD_MONTHS, PLAN_LIMITS, PLAN_PRICES, type BillingPeriod, type PracticePlan } from '@/types';

type PaidPlan = Exclude<PracticePlan, 'none'>;
const PAID: PaidPlan[] = ['solo', 'practice', 'organization'];
const usd = (n: number) => `$${n.toLocaleString('en-US', { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 })}`;
const CONTACT = 'matt@freedominterventions.com';

/**
 * The practice owner's plan and billing.
 * - iPhone: the plans Apple allows (Solo monthly/quarterly, Practice monthly) as App Store subscriptions. No links,
 *   prices or contact details for web-only plans here (App Store guidelines 3.1.1 / 3.1.3).
 * - Web: every plan through Square, auto-renewing.
 */
// Recreate the status reader on Android when the owner or organization changes.
function AndroidBilling() {
  const { pro, me } = usePro();
  const { session } = useFamily();
  return <PracticeBilling key={JSON.stringify([pro?.org.id, session?.user.id, me?.role])} />;
}

export default Platform.OS === 'android' ? AndroidBilling : PracticeBilling;

function PracticeBilling() {
  const { t } = useTranslation('pro');
  const { mode } = useFamily();
  const { pro, me, refresh } = usePro();
  const params = useLocalSearchParams<{ plan?: string; period?: string }>();
  const web = Platform.OS === 'web';
  const ios = Platform.OS === 'ios';
  const demo = mode === 'proDemo';
  const owner = me?.role === 'owner';
  const orgId = pro?.org.id;

  const [status, setStatus] = useState<PracticeBillingStatus | null>(null);
  const [products, setProducts] = useState<PurchasesStoreProduct[] | null>(null);
  const [plan, setPlan] = useState<PaidPlan>(PAID.includes(params.plan as PaidPlan) ? (params.plan as PaidPlan) : 'solo');
  const [period, setPeriod] = useState<BillingPeriod>(BILLING_PERIODS.includes(params.period as BillingPeriod) ? (params.period as BillingPeriod) : 'monthly');
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [confirmCancel, setConfirmCancel] = useState(false);
  // A link can name a plan to buy. Otherwise the choices start on the plan they have: nobody fixing a card should land on
  // the cheapest one.
  const seeded = useRef(PAID.includes(params.plan as PaidPlan));
  // Left the screen: stop waiting for the App Store's change to reach the plan.
  const left = useRef(false);
  const checkingAndroid = useRef(false);
  useEffect(() => {
    left.current = false;
    return () => {
      left.current = true;
    };
  }, []);

  /** Reads the plan; null when it couldn't be read (the plan shown, if any, is then the one read before). */
  const load = useCallback(async (): Promise<PracticeBillingStatus | null> => {
    if (!orgId || demo || !owner) return null;
    try {
      const read = await billingStatus(orgId);
      if (Platform.OS === 'android' && left.current) return null;
      setStatus(read);
      setLoadFailed(false);
      return read;
    } catch {
      // Never the server's wording. Without the current plan, the App Store options stay hidden (no double billing).
      setLoadFailed(true);
      return null;
    }
  }, [orgId, demo, owner]);

  useEffect(() => {
    load();
    if (ios && !demo && purchasesAvailable) getPracticeProducts().then(setProducts);
    else setProducts([]);
  }, [load, ios, demo]);

  useEffect(() => {
    if (seeded.current || !status) return;
    seeded.current = true;
    const held = PAID.includes(status.plan as PaidPlan) ? (status.plan as PaidPlan) : status.gracePlan ?? status.lastPlan;
    if (held && PAID.includes(held)) setPlan(held);
    const heldPeriod = status.billingPeriod ?? status.lastPeriod;
    if (heldPeriod && !BILLING_PERIODS.includes(params.period as BillingPeriod)) setPeriod(heldPeriod);
  }, [status, params.period]);

  if (!pro) return <ProNotLoaded title={t('billing.title')} />;
  const title = <Stack.Screen options={{ title: t('billing.title') }} />;
  if (!owner) {
    return (
      <Screen>
        {title}
        <Intro icon="lock-closed">{t('billing.ownerOnly')}</Intro>
      </Screen>
    );
  }

  const phase = status ? billingPhase(status) : 'trial';
  const active = phase === 'paid';
  // Its paid time ended, but the 3 days to renew haven't: the plan still counts (families keep Plus) until graceUntil.
  const inGrace = phase === 'grace';
  // The plan that ended (in its 3 days to renew, or over): what the card names.
  const endedPlan = status?.gracePlan && PAID.includes(status.gracePlan) ? status.gracePlan : status?.lastPlan && PAID.includes(status.lastPlan) ? status.lastPlan : undefined;
  // The plan they have or last had, so someone whose plan lapsed isn't walked down to the cheapest one.
  const heldPlan = active ? (status!.plan as PaidPlan) : endedPlan;
  const limitNow = heldPlan ? PLAN_LIMITS[heldPlan] : undefined;
  const limitChosen = PLAN_LIMITS[plan];
  // null is unlimited.
  const fewerFamilies = limitNow !== undefined && limitChosen !== null && (limitNow === null || limitChosen! < limitNow);
  // Still on the App Store: the server says so (appleActive); from an older function, an App Store row not canceled.
  // A canceled App Store subscription can be followed by a card checkout on the web.
  const onApple = active && (status?.appleActive ?? (status?.source === 'apple' && status?.status !== 'canceled'));
  const onSquare = active && status?.source === 'square';
  // A Square subscription that still charges, paid-up or not: after a failed renewal the plan's paid time runs out
  // while Square keeps the subscription (and a payment that goes through later turns the plan back on), so it can be
  // stopped then too.
  const renewingOnSquare = renewsOnSquare(status);
  /** The App Store has the change and the webhook brings it to the plan: read until it shows (the buttons stay busy). */
  const settle = async (shows: (s: PracticeBillingStatus) => boolean) => {
    const shown = await settleAppStorePlan(load, shows, { cancelled: () => left.current });
    if (!left.current) refresh().catch(() => {});
    return shown;
  };

  const buyApple = async (p: PurchasesStoreProduct) => {
    const meta = PRACTICE_PRODUCTS.find((x) => x.id === p.identifier);
    setBusy(p.identifier);
    setMsg(null);
    try {
      if (await buyStoreProduct(p)) {
        // The App Store applies an upgrade now, and any other change at the next renewal: no use waiting for that.
        const upgrade = meta?.plan === 'practice' && status?.plan === 'solo';
        if (onApple && !upgrade) {
          setMsg(t('billing.changesAtRenewal'));
          if (!left.current) refresh().catch(() => {});
          return;
        }
        setMsg(t('billing.thanks'));
        const shown = await settle((s) => s.source === 'apple' && s.plan === meta?.plan && s.billingPeriod === meta?.period);
        if (!shown) setMsg(t('billing.stillUpdating'));
      }
    } catch (e) {
      setMsg(t(isPaymentPending(e) ? 'billing.paymentPending' : 'billing.failed'));
    } finally {
      setBusy(null);
    }
  };

  const restoreApple = async () => {
    setBusy('restore');
    setMsg(null);
    try {
      if (!(await restorePracticePlan())) return setMsg(t('subscription:nothingToRestore'));
      const shown = await settle((s) => s.source === 'apple' && s.plan !== 'none' && !!s.planUntil);
      setMsg(shown ? t('subscription:restored') : t('billing.stillUpdating'));
    } catch {
      setMsg(t('billing.failed'));
    } finally {
      setBusy(null);
    }
  };

  const checkout = async () => {
    if (!web) return;
    if (demo) return setMsg(t('billing.demo'));
    if (!orgId) return;
    setBusy('checkout');
    setMsg(null);
    try {
      const returnUrl = web && typeof window !== 'undefined' ? `${window.location.origin}/billing-complete` : undefined;
      const { url } = await startCheckout(orgId, plan, period, returnUrl);
      if (web && typeof window !== 'undefined') window.location.assign(url);
      else await Linking.openURL(url);
    } catch (e) {
      const code = e instanceof Error ? e.message : '';
      // Known codes are translated; anything else (server or Square wording) gets the friendly line, never raw text.
      setMsg(code === 'apple_active' ? t('billing.appleActive') : code === 'already_on_plan' ? t('billing.alreadyOnPlan') : code === 'checkout_finishing' ? t('billing.finishing') : t('billing.failed'));
      setBusy(null);
    }
  };

  const stopRenewing = async () => {
    if (!web) return;
    if (!orgId) return;
    setBusy('cancel');
    setMsg(null);
    try {
      await cancelRenewal(orgId);
      setConfirmCancel(false);
      // "Stays active until the end of what you've paid for" is only true of a plan that is still paid for.
      setMsg(t(active ? 'billing.cancelled' : 'billing.cancelledLapsed'));
      // Stopped. If the plan can't be read again just now, show the one read before as not renewing, so the card
      // doesn't still say it renews (with Stop renewal under "Renewal stopped").
      if (!(await load())) setStatus((s) => s && { ...s, status: 'canceling' });
    } catch (e) {
      if (e instanceof Error && e.message === 'billing_changed') {
        // The practice's billing moved to a newer subscription (a plan change just went through) and nothing was
        // cancelled: show the plan as it is now, so a second Cancel is a choice about that plan, not the old one.
        setConfirmCancel(false);
        refresh().catch(() => {});
        if (await load()) setMsg(t('billing.changed'));
        else {
          // The plan read before is no longer the current one: don't keep showing it (or its Cancel). The card says the
          // plan couldn't be loaded, with Try again, and this Cancel didn't go through.
          setStatus(null);
          setMsg(t('billing.failed'));
        }
      } else setMsg(t('billing.failed'));
    } finally {
      setBusy(null);
    }
  };

  const price = PLAN_PRICES[plan][period];
  const months = PERIOD_MONTHS[period];

  return (
    <Screen>
      {title}

      <Card style={{ gap: space(1.5) }}>
        <Label>{t('billing.current')}</Label>
        {demo ? (
          <Body>{t('billing.demo')}</Body>
        ) : loadFailed && !status ? (
          <View style={{ gap: space(2) }}>
            <Small style={{ color: colors.coralDeep }}>{t('billing.loadFailed')}</Small>
            <Button small kind="secondary" icon="refresh" title={t('common:actions.tryAgain')} onPress={load} />
          </View>
        ) : !status ? (
          <ActivityIndicator color={colors.bridge} />
        ) : active ? (
          <>
            <H2>{t(`plan.names.${status.plan}`)}</H2>
            <Small style={{ color: colors.ink }}>
              {t(`billing.status.${status.status ?? 'manual'}`, { date: fmtDay(dayKey(new Date(status.planUntil!))) })}
            </Small>
            {status.source ? <Small>{t(`billing.source.${status.source}`)}</Small> : null}
            {/* This plan doesn't renew itself, but the one before it still does: say what "Stop renewal" below stops. */}
            {web && oldPlanRenews(status) ? <Small style={{ color: colors.ink }}>{t('billing.oldRenewal')}</Small> : null}
          </>
        ) : inGrace && endedPlan ? (
          <>
            <H2>{t(`plan.names.${endedPlan}`)}</H2>
            <Small style={{ color: colors.ink }}>{t(`billing.grace.${graceLine(status)}`, { date: fmtDay(dayKey(new Date(status.graceUntil!))) })}</Small>
            {status.source ? <Small>{t(`billing.source.${status.source}`)}</Small> : null}
          </>
        ) : (
          <>
            <Body>{endedPlan ? t('billing.lapsed', { plan: t(`plan.names.${endedPlan}`) }) : t('billing.trial')}</Body>
            {/* The plan is over but its Square subscription isn't: say so, since a payment would turn it back on. */}
            {renewingOnSquare ? <Small style={{ color: colors.ink }}>{t(web ? 'billing.stillRenewing' : ios ? 'billing.stillRenewingApp' : 'billing.android.renewing')}</Small> : null}
          </>
        )}
      </Card>

      {demo && !web ? null : ios ? (
        // ---- iPhone: App Store subscriptions only ----
        onSquare ? (
          <Intro icon="information-circle">{t('billing.onWebIos')}</Intro>
        ) : !status ? null : (
          <>
            {products === null ? (
              <ActivityIndicator color={colors.bridge} />
            ) : products.length === 0 ? (
              <Intro icon="information-circle">{t('billing.storeUnavailable')}</Intro>
            ) : (
              products.map((p) => {
                const meta = PRACTICE_PRODUCTS.find((x) => x.id === p.identifier)!;
                const limit = PLAN_LIMITS[meta.plan];
                return (
                  <Card key={p.identifier} style={{ gap: space(2) }}>
                    <Row style={{ justifyContent: 'space-between' }}>
                      <H2>{t(`plan.names.${meta.plan}`)}</H2>
                      <H2 style={{ color: colors.bridge }}>
                        {p.priceString}
                        <Text style={{ fontSize: 14, color: colors.muted }}>{t(`billing.per.${meta.period}`)}</Text>
                      </H2>
                    </Row>
                    <Small>{limit === null ? t('plan.unlimited') : t('billing.families', { count: limit })}</Small>
                    <Button
                      title={busy === p.identifier ? t('common:actions.oneMoment') : onApple && status?.plan === meta.plan && status.billingPeriod === meta.period ? t('billing.currentPlan') : t('billing.subscribe')}
                      disabled={!!busy || (onApple && status?.plan === meta.plan && status.billingPeriod === meta.period)}
                      onPress={() => buyApple(p)}
                    />
                  </Card>
                );
              })
            )}
            {/* App Store guideline 3.1.1: auto-renewing plans sold here need a restore here (a practice can't reach /tools/subscription). */}
            {purchasesAvailable ? (
              <Button kind="secondary" icon="refresh" title={busy === 'restore' ? t('common:actions.oneMoment') : t('subscription:restore')} disabled={!!busy} onPress={restoreApple} />
            ) : null}
            <Small>{t('billing.moreFamiliesIos')}</Small>
            <Small style={{ textAlign: 'center' }}>{t('billing.appleLegal')}</Small>
            <Row style={{ justifyContent: 'center', gap: space(4), flexWrap: 'wrap' }}>
              <Button small kind="ghost" title={t('subscription:terms')} onPress={() => Linking.openURL(TERMS_URL)} />
              <Button small kind="ghost" title={t('subscription:privacy')} onPress={() => Linking.openURL(PRIVACY_URL)} />
              <Button small kind="ghost" title={t('subscription:eula')} onPress={() => Linking.openURL('https://www.apple.com/legal/internet-services/itunes/dev/stdeula/')} />
              <Button small kind="ghost" title={t('subscription:manage')} onPress={() => Linking.openURL('https://apps.apple.com/account/subscriptions')} />
            </Row>
          </>
        )
      ) : web ? (
        // ---- Web: every plan through Square ----
        onApple ? (
          <Intro icon="logo-apple">{t('billing.appleActive')}</Intro>
        ) : status && !status.squareReady ? (
          <Intro icon="information-circle">{t('billing.squareNotReady', { email: CONTACT })}</Intro>
        ) : (
          <Card style={{ gap: space(2.5) }}>
            <Label>{t('billing.choosePlan')}</Label>
            <Chips options={PAID} value={plan} onChange={setPlan} labels={Object.fromEntries(PAID.map((x) => [x, t(`plan.names.${x}`)]))} />
            <Label>{t('billing.choosePeriod')}</Label>
            <Chips options={BILLING_PERIODS} value={period} onChange={setPeriod} labels={Object.fromEntries(BILLING_PERIODS.map((x) => [x, t(`billing.periods.${x}`)]))} />
            <View>
              <Text style={{ fontSize: 30, fontWeight: '900', color: colors.ink, fontVariant: ['tabular-nums'] }}>
                {usd(price)}
                <Text style={{ fontSize: 16, color: colors.muted }}>{t(`billing.per.${period}`)}</Text>
              </Text>
              <Small>
                {months > 1 ? t('billing.perMonth', { price: usd(Math.round(price / months)) }) + ' · ' : ''}
                {PLAN_LIMITS[plan] === null ? t('plan.unlimited') : t('billing.families', { count: PLAN_LIMITS[plan]! })}
              </Small>
            </View>
            {(active || inGrace) && status?.status === 'past_due' ? <Small style={{ color: colors.ink }}>{t('billing.pastDueCard')}</Small> : null}
            {fewerFamilies ? <Small style={{ color: colors.coralDeep }}>{t(active || inGrace ? 'billing.fewerFamilies' : 'billing.fewerFamiliesLast', { limit: limitChosen })}</Small> : null}
            <Button icon="lock-closed" title={busy === 'checkout' ? t('common:actions.oneMoment') : t('billing.checkout')} disabled={!!busy} onPress={checkout} />
            <Small>{t('billing.squareNote')}</Small>
          </Card>
        )
      ) : (
        <View style={{ gap: space(2) }}>
          <Intro icon="information-circle">{t('billing.android.info')}</Intro>
          {loadFailed && status ? <Small>{t('billing.loadFailed')}</Small> : null}
          {status ? <Button kind="secondary" icon="refresh" title={t('billing.android.refresh')} disabled={!!busy}
            onPress={async () => {
              if (left.current || checkingAndroid.current) return;
              checkingAndroid.current = true;
              setBusy('read');
              try {
                if (await load() && !left.current) await refresh().catch(() => { if (!left.current) setLoadFailed(true); });
              } finally {
                checkingAndroid.current = false;
                if (!left.current) setBusy(null);
              }
            }} /> : null}
        </View>
      )}

      {web && renewingOnSquare ? (
        confirmCancel ? (
          <Card tint={colors.coralSoft} style={{ gap: space(2) }}>
            <Body>
              {active && oldPlanRenews(status)
                ? t('billing.cancelConfirmOld', { date: fmtDay(dayKey(new Date(status!.planUntil!))) })
                : active
                ? t('billing.cancelConfirm', { date: fmtDay(dayKey(new Date(status!.planUntil!))) })
                : inGrace
                  ? t('billing.cancelConfirmGrace', { date: fmtDay(dayKey(new Date(status!.graceUntil!))) })
                  : t('billing.cancelConfirmEnded')}
            </Body>
            <Row style={{ gap: 8 }}>
              <Button small kind="danger" title={busy === 'cancel' ? t('common:actions.oneMoment') : t('billing.cancelYes')} disabled={!!busy} onPress={stopRenewing} />
              <Button small kind="secondary" title={t('billing.cancelNo')} onPress={() => setConfirmCancel(false)} />
            </Row>
          </Card>
        ) : (
          <Button kind="ghost" title={t('billing.cancel')} onPress={() => setConfirmCancel(true)} />
        )
      ) : null}

      {msg ? <Body style={{ textAlign: 'center' }}>{msg}</Body> : null}
      <Button kind="ghost" icon="arrow-back" title={t('billing.back')} onPress={() => (router.canGoBack() ? router.back() : router.replace('/pro'))} />
    </Screen>
  );
}
