import { Ionicons } from '@expo/vector-icons';
import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, Linking, Platform, Text, View } from 'react-native';
import type { PurchasesPackage } from 'react-native-purchases';
import { Body, Button, Card, H1, H2, Intro, Row, Screen, Small } from '@/components/ui';
import { dayKey, fmtDay } from '@/lib/dates';
import { PRIVACY_URL, TERMS_URL } from '@/lib/legal';
import { APP_STORE_URL } from '@/lib/links';
import { buy, getPackages, eligibleFamilyTrials, purchasesAvailable, restore, isPaymentPending } from '@/lib/purchases';
import { serverNowMs } from '@/lib/serverClock';
import { useFamily } from '@/store/FamilyStore';
import { colors, space } from '@/theme';
import { licensedPractice } from '@/lib/chatRelease';

// Metro can resolve the tester module only in explicitly opted-in local Android development.
const PhoneChecks = typeof __DEV__ !== 'undefined' && __DEV__ && Platform.OS === 'android' &&
  process.env.EXPO_PUBLIC_FB_PHONE_TEST === '1' ? require('../../phone-test/Panel').PhoneChecks : null;

const BENEFITS = ['coach', 'program', 'sos', 'family', 'support'] as const;
/** What sent someone here, said first: a tool's own button lands on this page. */
const WHY = ['docs', 'letters'] as const;
/** RevenueCat package types → how often it bills (shown next to the App Store's price). */
/** How many times the family is read again after a purchase or restore before the screen says it hasn't shown up yet. */
const SETTLE_TRIES = 8;
const PERIODS: Partial<Record<string, string>> = { WEEKLY: 'week', MONTHLY: 'month', TWO_MONTH: 'twoMonths', THREE_MONTH: 'threeMonths', SIX_MONTH: 'sixMonths', ANNUAL: 'year' };

export default function Subscription() {
  const { t } = useTranslation('subscription');
  const { from, why } = useLocalSearchParams<{ from?: string; why?: string }>();
  const { state, mode, refresh, session } = useFamily();
  const android = Platform.OS === 'android';
  // Plan dates are the server's, so they are read against its clock (serverClock.ts), as the store does.
  const future = (v?: string) => !!v && new Date(v).getTime() > serverNowMs();
  // Family Plus is either the family's own subscription or included by a practice they work with.
  const sponsored = future(state.plan?.sponsorUntil);
  // Synced: the server's dates decide (premium is read from them, and goes stale once a sponsorship ends between
  // reads). The demo has no dates, so its premium flag stands for its own subscription.
  const ownActive = future(state.plan?.ownUntil) || (mode !== 'synced' && !!state.premium && !sponsored);
  // Ending only when it really is: a practice still connected and on a paid plan renews it (its date is always about a
  // month out), so "ends soon, subscribe" would show every month to families whose Family Plus is covered.
  // In its 3 days to renew the practice's plan has lapsed: that's when the family most needs to hear it may end.
  const sponsorOrg = state.care?.orgs.find((o) => o.id === state.plan?.sponsorOrgId);
  const sponsorRenews = !!licensedPractice(state, state.plan?.sponsorOrgId) && future(sponsorOrg?.planUntil);
  const sponsorEndsSoon = sponsored && new Date(state.plan!.sponsorUntil!).getTime() - serverNowMs() < 15 * 864e5 && !sponsorRenews;
  // null while loading; loadFailed when the store couldn't be reached (a Retry, not "coming soon").
  const [pkgs, setPkgs] = useState<PurchasesPackage[] | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const loadSeq = useRef(0);
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  // A purchase or restore went through in the App Store; the message follows what the family's plan actually shows.
  const [done, setDone] = useState<'bought' | 'restored' | 'pending' | null>(null);
  // The wait for the server ended without the family's own Plus showing: say so, and what to do, rather than "it can
  // take a minute" for good (a restore the server had nothing on file for sat there until the next renewal).
  const [notYet, setNotYet] = useState(false);
  // Bind status to this screen and identity generation. A -> B -> A must
  // invalidate the first A's pending callbacks too. Refresh only reads access.
  const viewer = JSON.stringify([mode, session?.user.id, state.familyId]);
  const owner = useRef({ viewer, reading: false });
  if (owner.current.viewer !== viewer) owner.current = { viewer, reading: false };
  const scope = owner.current;
  const [trials, setTrials] = useState<{ scope: typeof scope; ids: string[] } | null>(null);
  const hasTrial = (pkg: PurchasesPackage) => trials?.scope === scope && trials.ids.includes(pkg.product.identifier);
  const [playHelp, setPlayHelp] = useState<typeof scope | null>(null);
  const [access, setAccess] = useState<{ scope: typeof scope; state: 'reading' | 'failed' } | null>(null);
  const checkAccess = async () => {
    if (!android || !active.current || owner.current !== scope || scope.reading ||
        mode !== 'synced' || !session?.user.id || !state.familyId) return;
    scope.reading = true;
    setAccess({ scope, state: 'reading' });
    try {
      await refresh();
      if (active.current && owner.current === scope) setAccess(null);
    } catch {
      if (active.current && owner.current === scope) setAccess({ scope, state: 'failed' });
    } finally {
      scope.reading = false;
    }
  };
  const openPlay = async () => {
    if (!android || !active.current || owner.current !== scope) return;
    setPlayHelp(null);
    try { await Linking.openURL('https://play.google.com/store/account/subscriptions'); }
    catch { if (active.current && owner.current === scope) setPlayHelp(scope); }
  };
  const inFlight = useRef(false);
  const active = useRef(true);
  useEffect(() => {
    active.current = true;
    return () => { active.current = false; };
  }, []);
  // The family's own Plus (the same test as ownActive): a sponsored family's premium is already true, so it can't tell
  // whether the purchase has reached the server yet.
  const ownPlus = useRef(ownActive);
  ownPlus.current = ownActive;
  const storeReady = purchasesAvailable && Platform.OS === 'ios' && mode === 'synced';
  const per = (p: PurchasesPackage) => (PERIODS[p.packageType] ? t(`per.${PERIODS[p.packageType]}`) : '');
  const monthly = pkgs?.find((p) => p.packageType === 'MONTHLY') ?? pkgs?.[0];

  // Only the latest load answers (a Retry, or the store becoming ready, starts a new one).
  const loadPackages = async () => {
    const seq = ++loadSeq.current;
    setLoadFailed(false);
    setPkgs(null);
    setTrials(null);
    const found = await getPackages().catch(() => null);
    if (seq !== loadSeq.current) return;
    if (found) {
      setPkgs(found);
      if (session?.user.id && found.length && eligibleFamilyTrials) {
        const ids = await eligibleFamilyTrials(found, session.user.id);
        if (active.current && seq === loadSeq.current && owner.current === scope) setTrials({ scope, ids });
      }
    } else setLoadFailed(true);
  };

  useEffect(() => {
    if (storeReady) void loadPackages();
    else {
      loadSeq.current++;
      setLoadFailed(false);
      setPkgs([]);
    }
  }, [storeReady, viewer]);

  // App Store → RevenueCat → our server takes a moment: reload the family until Plus shows. About half a minute; then
  // the screen stops saying it is on its way and says what to do (SETTLE_TRIES reads, 3 s apart).
  const settle = async () => {
    for (let i = 0; i < SETTLE_TRIES && active.current && !ownPlus.current; i++) {
      await refresh().catch(() => {});
      await new Promise((r) => setTimeout(r, 3000));
    }
    if (active.current && !ownPlus.current) setNotYet(true);
  };

  // A second tap can land before React disables the buttons. Keep both actions
  // locked through the family refresh, including the wait for the webhook.
  const transact = async (pkg?: PurchasesPackage) => {
    if (!storeReady || inFlight.current || owner.current !== scope || !active.current) return;
    inFlight.current = true;
    setBusy(pkg?.identifier ?? 'restore');
    setMsg(null);
    setDone(null);
    setNotYet(false);
    try {
      if (pkg) {
        // A completed store transaction can reach our server before the SDK
        // reports the entitlement. In either case the family's plan decides.
        if (hasTrial(pkg)) {
          const ids = await eligibleFamilyTrials([pkg], session?.user.id ?? '');
          if (!active.current || owner.current !== scope) return;
          if (!ids.includes(pkg.product.identifier)) {
            setTrials(null);
            setMsg(t('trialChanged'));
            return;
          }
        }
        const confirmed = await buy(pkg);
        setDone(confirmed ? 'bought' : 'pending');
      } else {
        if (!(await restore())) return setMsg(t('nothingToRestore'));
        setDone('restored');
      }
      await settle();
    } catch (e) {
      if (!pkg) setMsg(t('restoreFailed'));
      else if (!(e as { userCancelled?: boolean })?.userCancelled) {
        setMsg(t(isPaymentPending(e) ? 'paymentPending' : 'failed'));
      }
    } finally {
      inFlight.current = false;
      setBusy(null);
    }
  };

  const receiptMessage = () => {
    if (ownActive) return t(done === 'restored' ? 'restored' : 'thanks');
    if (notYet) return t(done === 'restored' ? 'restoreNotYet' : 'purchaseNotYet');
    return t(done === 'pending' ? 'pending' : 'received');
  };

  return (
    <Screen>
      <Stack.Screen options={{ title: t('title') }} />
      <View style={{ alignItems: 'center', gap: space(2), paddingVertical: space(3) }}>
        <View style={{ width: 64, height: 64, borderRadius: 20, backgroundColor: colors.sunrise, alignItems: 'center', justifyContent: 'center' }}>
          <Ionicons name="star" size={30} color="#fff" />
        </View>
        <H1>{t('headline')}</H1>
        <Small style={{ textAlign: 'center', maxWidth: 420 }}>{t('subhead')}</Small>
      </View>

      {/* Sent here with a question unanswered: it might have been an emergency in words the app didn't recognize. */}
      {(WHY as readonly string[]).includes(why ?? '') ? <Intro icon="star">{t(`upsell.${why}`)}</Intro> : null}
      {from === 'limit' ? (
        <Card tint={colors.coralSoft} style={{ gap: space(2) }}>
          <Body style={{ fontWeight: '800', color: colors.coralDeep }}>{t('safety.title')}</Body>
          <Small style={{ color: colors.ink }}>{t('safety.body')}</Small>
          <Button small kind="danger" icon="call" title={t('safety.open')} onPress={() => router.push('/tools/crisis')} />
        </Card>
      ) : null}

      {ownActive ? (
        <Intro icon="checkmark-circle" color={colors.sage}>
          {t('active')}
        </Intro>
      ) : sponsored ? (
        <Intro icon="gift" color={colors.sage}>
          {!sponsorEndsSoon
            ? t('sponsored', { org: state.plan?.sponsorOrg })
            : monthly
            ? t('sponsoredEndingPrice', { org: state.plan?.sponsorOrg, date: fmtDay(dayKey(new Date(state.plan!.sponsorUntil!))), price: `${monthly.product.priceString}${per(monthly)}` })
            : t(android ? 'androidEnding' : 'sponsoredEnding', { org: state.plan?.sponsorOrg, date: fmtDay(dayKey(new Date(state.plan!.sponsorUntil!))) })}
        </Intro>
      ) : null}

      <Card style={{ gap: space(3) }}>
        {BENEFITS.map((b) => (
          <Row key={b} style={{ alignItems: 'flex-start' }}>
            <Ionicons name="checkmark-circle" size={20} color={colors.sage} />
            <View style={{ flex: 1 }}>
              <H2 style={{ fontSize: 15 }}>{t(`benefits.${b}.title`)}</H2>
              <Small>{t(`benefits.${b}.body`)}</Small>
            </View>
          </Row>
        ))}
      </Card>

      {!done && !ownActive && (!sponsored || sponsorEndsSoon) ? (
        mode === 'demo' ? (
          <Intro icon="information-circle">{t(process.env.EXPO_PUBLIC_DEMO_SITE === '1' ? 'demoSite' : 'demo')}</Intro>
        ) : android ? (
          <Intro icon="information-circle">{t('androidUnavailable')}</Intro>
        ) : !storeReady ? (
          <View style={{ gap: space(2) }}>
            <Intro icon="information-circle">{Platform.OS === 'web' ? t('webOnly') : t('comingSoon')}</Intro>
            {Platform.OS === 'web' ? <Button kind="secondary" icon="logo-apple" title={t('getApp')} onPress={() => void Linking.openURL(APP_STORE_URL).catch(() => {})} /> : null}
          </View>
        ) : loadFailed ? (
          <View style={{ gap: space(2), alignItems: 'center' }}>
            <Body style={{ textAlign: 'center' }}>{t('loadFailed')}</Body>
            <Button small kind="secondary" icon="refresh" title={t('common:actions.tryAgain')} onPress={() => void loadPackages()} />
          </View>
        ) : pkgs === null ? (
          <ActivityIndicator color={colors.bridge} />
        ) : pkgs.length === 0 ? (
          <Intro icon="information-circle">{t('comingSoon')}</Intro>
        ) : (
          pkgs.map((p) => (
            <Card key={p.identifier} style={{ gap: space(2) }}>
              <Row style={{ justifyContent: 'space-between' }}>
                <H2>{p.product.title}</H2>
                <H2 style={{ color: colors.bridge }}>
                  {p.product.priceString}
                  <Text style={{ fontSize: 14, color: colors.muted }}>{per(p)}</Text>
                </H2>
              </Row>
              {p.product.description ? <Small>{p.product.description}</Small> : null}
              {hasTrial(p) ? <Body>{t('trialTerms', { price: p.product.priceString + per(p) })}</Body> : null}
              <Button title={busy === p.identifier ? t('common:actions.oneMoment') : t(hasTrial(p) ? 'trialReview' : 'subscribe')} disabled={!!busy} onPress={() => transact(p)} />
            </Card>
          ))
        )
      ) : null}

      {done ? <Body style={{ textAlign: 'center' }}>{receiptMessage()}</Body> : null}
      {msg ? <Body style={{ textAlign: 'center' }}>{msg}</Body> : null}

      {storeReady ? <Button kind="ghost" title={busy === 'restore' ? t('common:actions.oneMoment') : t('restore')} onPress={() => transact()} disabled={!!busy} /> : null}
      {PhoneChecks && mode === 'synced' && session?.user.id && state.familyId ?
        <PhoneChecks key={viewer} user={session.user.id} family={state.familyId} /> : null}
      {android && mode === 'synced' && session?.user.id && state.familyId ? (
        <>
          <Button kind="ghost" icon="refresh" title={t('androidRefresh')} disabled={access?.scope === scope && access.state === 'reading'} onPress={checkAccess} />
          {access?.scope === scope && access.state === 'reading' ? <ActivityIndicator color={colors.bridge} /> : null}
          {access?.scope === scope && access.state === 'failed' ? <Small>{t('androidRefreshError')}</Small> : null}
        </>
      ) : null}
      <Small style={{ textAlign: 'center' }}>{t(android ? 'androidLegal' : 'legal')}</Small>
      {android && playHelp === scope ? <Small>{t('androidPlayHelp')}</Small> : null}
      <Row style={{ justifyContent: 'center', gap: space(2), flexWrap: 'wrap' }}>
        <Button small kind="ghost" title={t('terms')} onPress={() => Linking.openURL(TERMS_URL)} />
        <Button small kind="ghost" title={t('privacy')} onPress={() => Linking.openURL(PRIVACY_URL)} />
        {android ? (
          <Button small kind="ghost" title={t('androidManage')} onPress={openPlay} />
        ) : <Button small kind="ghost" title={t('eula')} onPress={() => Linking.openURL('https://www.apple.com/legal/internet-services/itunes/dev/stdeula/')} />}
        {Platform.OS === 'ios' ? <Button small kind="ghost" title={t('manage')} onPress={() => Linking.openURL('https://apps.apple.com/account/subscriptions')} /> : null}
      </Row>
    </Screen>
  );
}
