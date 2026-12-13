import i18n from '@/i18n';
import { Stack, router, useSegments, type ErrorBoundaryProps } from 'expo-router';
import { HeaderTitle, type HeaderTitleProps } from 'expo-router/react-navigation';
import { StatusBar } from 'expo-status-bar';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { fmtDay } from '@/lib/dates';
import { ActivityIndicator, AppState, Image, Linking, Platform, ScrollView, StyleSheet, Text, View, Pressable } from 'react-native';
import { WebHomeButton } from '@/components/WebHomeButton';
import { KeyboardProvider } from 'react-native-keyboard-controller';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { apptName } from '@/lib/labels';
import { isCrisisScreen, openWhileOffline } from '@/lib/offlineRoutes';
import { useNotificationPrivacy, reportSchedule } from '@/lib/notificationPrivacy';
import { doseBodyText, syncReminders } from '@/lib/reminders';
import { recoveryMember } from '@/lib/scores';
import { onEditsChange } from '@/data/writeQueue';
import { reviewQueue } from '@/data/editReview';
import { QueryProvider } from '@/data/QueryProvider';
import { FamilyProvider, useFamily } from '@/store/FamilyStore';
import { ProProvider } from '@/store/ProStore';
import { AiConsentProvider } from '@/components/AiConsent';
import { EasyHomeButton, EasyViewProvider, useEasyView } from '@/components/EasyView';
import { BrandProvider } from '@/components/BrandProvider';
import { DemoSiteBridge } from '@/components/DemoSiteBridge';
import { NotificationTaps } from '@/components/NotificationTaps';
import { SwitchesAndUsage } from '@/components/SwitchesAndUsage';
import { familyScreenLayout } from '@/components/FamilyScreenLayout';
import { colors } from '@/theme';

/** Web only: remember where a signed-out visitor was headed, and hand it back once after sign-in. */
const NEXT_KEY = 'familybridge:next';
function rememberNext() {
  try {
    if (typeof window !== 'undefined') window.sessionStorage.setItem(NEXT_KEY, window.location.pathname + window.location.search);
  } catch {
    /* storage blocked */
  }
}
function takeNext(): string | null {
  try {
    if (typeof window === 'undefined') return null;
    const next = window.sessionStorage.getItem(NEXT_KEY);
    window.sessionStorage.removeItem(NEXT_KEY);
    return next && next.startsWith('/pro/') ? next : null;
  } catch {
    return null;
  }
}

/** Sends people to the right place for their state: welcome → onboarding → the app. */
function Gate() {
  const { mode, syncError, state, me, isAdmin, session, dismissSyncError, waitingToSend } = useFamily();
  const { on: easy } = useEasyView();
  const { t } = useTranslation();
  const segments = useSegments();
  const seg = segments as string[];
  const at = seg[0];

  useEffect(() => {
    if (mode === 'loading') return;
    // A password-reset link must open even while signed out (and not bounce once the reset session starts).
    if (at === 'reset-password') return;
    // The email-confirmation link's page: it only says the email is confirmed, in any state.
    if (at === 'email-confirmed') return;
    // Square returns the practice owner here after paying — it must open whatever state this browser is in.
    if (at === 'billing-complete') return;
    // Invite and connect links keep their code, then send the person on themselves.
    if (at === 'join' || at === 'connect') return;
    // Crisis & Safety (911, 988, Poison Control, overdose steps) opens in every state: signed out, setting up, waiting for
    // approval, offline, a practice account. Help in an emergency never waits for an account.
    if (at === 'tools' && seg[1] === 'crisis') return;
    // Admins can open the portal from any signed-in state; the admin demo lives there. The store's isAdmin check can
    // still be in flight when mode settles, so any signed-in account is left on /admin: its layout runs its own
    // is_app_admin check and shows non-admins an admins-only message.
    if (at === 'admin' && (isAdmin || mode === 'adminDemo' || (!!session && mode !== 'signedOut' && mode !== 'offline'))) return;
    if (mode === 'adminDemo') {
      router.replace('/admin');
      return;
    }
    if (mode === 'noFamily' && isAdmin && at !== 'onboarding') {
      router.replace('/admin');
      return;
    }
    // Web: a plan picked on familybridgeapp.com (/pro/billing?plan=…) survives the sign-in.
    if (mode === 'signedOut' && at === 'pro' && seg[1] === 'billing') rememberNext();
    if (mode === 'offline') {
      // Crisis & Safety stays reachable: its call buttons and overdose steps need no connection.
      if (!openWhileOffline(seg)) router.replace('/offline');
      return;
    }
    if (mode === 'signedOut' && at !== 'welcome') router.replace('/welcome');
    else if (mode === 'noFamily' && at !== 'onboarding') router.replace('/onboarding');
    else if (mode === 'pending' && at !== 'pending') router.replace('/pending');
    else if (mode === 'proPending' && !(at === 'pro' && seg[1] === 'pending')) router.replace('/pro/pending');
    else if ((mode === 'pro' || mode === 'proDemo') && (at !== 'pro' || seg[1] === 'pending')) router.replace((takeNext() ?? '/pro') as '/pro');
    else if ((mode === 'demo' || mode === 'synced') && (at === 'welcome' || at === 'onboarding' || at === 'pending' || at === 'pro' || at === 'offline')) router.replace('/');
  }, [mode, at, segments, isAdmin, session]);

  // Real accounts only: remind this person about the doses, appointments and kits Today reminds them of (their own and
  // a no-account member's they look after). Also re-checked when the app
  // comes back to the foreground (e.g. right after they allow notifications).
  const privacy = useNotificationPrivacy();
  const [foreground, setForeground] = useState(0);
  // The "waiting to send" note can be put away; it comes back when the number of waiting edits changes.
  const [waitingSeen, setWaitingSeen] = useState(0);
  const [review, setReview] = useState('');
  const [reviewSeen, setReviewSeen] = useState('');
  useEffect(() => {
    const read = () => setReview(mode === 'synced' ? reviewQueue(session?.user.id, state.familyId)
      .filter((entry) => entry.refused).map((entry) => entry.edit.id).join('|') : '');
    read();
    return onEditsChange(read);
  }, [mode, session?.user.id, state.familyId]);
  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => s === 'active' && setForeground((n) => n + 1));
    return () => sub.remove();
  }, []);
  useEffect(() => {
    if (mode !== 'synced' || !me || privacy.enabled === null) return;
    let active = true;
    const schedule = syncReminders(state, me.id, {
      privateBody: privacy.enabled ? t('common:device.privateBody') : undefined,
      doseTitle: (med, whose) => (whose !== undefined ? t('reminders:doseTitleFor', { med, name: whose }) : t('reminders:doseTitle', { med })),
      doseBody: (dose) => doseBodyText(t, dose),
      apptTitle: (title, kind, whose) => t(whose !== undefined ? 'reminders:apptTitleFor' : 'reminders:apptTitle', { title: apptName({ title, kind }, t), name: whose }),
      apptBody: (provider) => t('reminders:apptBody', { provider }),
      // Someone else's medication or appointment on this phone's lock screen: the name of it stays in the app.
      forSomeoneBody: () => t('reminders:forSomeoneBody'),
      kitTitle: () => t('safety:reminders.kitTitle'),
      kitBody: (where, day, today) => (today ? t('safety:reminders.kitExpiredBody', { where }) : t('safety:reminders.kitBody', { where, day: fmtDay(day) })),
      outreachTitle: () => t('safety:reminders.outreachTitle'),
      outreachBody: () => t('safety:reminders.outreachBody', { name: recoveryMember(state)?.name.split(' ')[0] ?? '' }),
    }, { synced: true, demo: false, easy }).catch((err) => { if (active) reportSchedule(false); return err ?? true; });
    void schedule.then((failure) => { if (active && !failure) reportSchedule(true); });
    return () => { active = false; };
  }, [mode, me, state, t, foreground, easy, privacy.enabled, privacy.revision]);

  if (mode === 'loading') {
    return (
      <View style={[StyleSheet.absoluteFill, styles.splash]}>
        <Image source={require('../assets/logo.png')} style={{ width: 72, height: 72 }} accessibilityLabel="FamilyBridge" />
        <ActivityIndicator color={colors.bridge} />
      </View>
    );
  }
  // The offline screen says it itself, and the banner would sit over its heading.
  // Nor over Crisis & Safety, where it would hide "Call 911". It can be dismissed, as it sits over the screen below.
  if (syncError && mode !== 'offline' && !isCrisisScreen(seg)) {
    return (
      <Pressable style={styles.banner} accessibilityRole="button" accessibilityHint={t('actions.dismiss')} onPress={dismissSyncError}>
        {/* Only a failed save gets "Couldn't save": this is also where a failed read says so. */}
        <Text style={styles.bannerText}>{syncError === t('auth:errors.loadFailed') || syncError === t('reminderCleanup') || syncError === t('signOutFailed') || syncError === t('offlineCopy') || syncError === t('queuedDropped') ? syncError : t('syncError', { message: syncError })}</Text>
      </Pressable>
    );
  }
  if (review && review !== reviewSeen && mode === 'synced' && !isCrisisScreen(seg) && seg[1] !== 'device') {
    return <Pressable style={styles.banner} accessibilityRole="button" onPress={() => { setReviewSeen(review); router.push('/tools/device'); }}>
      <Text style={styles.bannerText}>{t('device.refused')} · {t('device.review')}</Text>
    </Pressable>;
  }
  // 7.0: edits made offline that are kept on this phone and not sent yet (never shown as saved to the family).
  if (waitingToSend > 0 && seg[1] !== 'device' && waitingToSend !== waitingSeen && (mode === 'synced' || mode === 'demo') && !isCrisisScreen(seg)) {
    return (
      <Pressable style={[styles.banner, styles.waiting]} accessibilityRole="button" accessibilityHint={t('device.review')} onPress={() => { setWaitingSeen(waitingToSend); router.push('/tools/device'); }}>
        <Text style={styles.bannerText}>{t('waitingToSend', { count: waitingToSend })} · {t('device.review')}</Text>
      </Pressable>
    );
  }
  return null;
}

/**
 * Anything that fails while drawing a screen ends here rather than on a blank page. Plain pieces and i18n directly, since
 * whatever broke may be a provider. The crisis numbers come first: whoever opened the app may need them now.
 */
export function ErrorBoundary({ error, retry }: ErrorBoundaryProps) {
  useEffect(() => {
    console.error('screen failed to draw', error);
  }, [error]);
  return (
    <ScrollView contentContainerStyle={{ flexGrow: 1, justifyContent: 'center', gap: 16, padding: 24, backgroundColor: colors.bg }}>
      <Text style={{ fontSize: 22, fontWeight: '800', color: colors.ink }}>{i18n.t('common:crash.title')}</Text>
      <Text style={{ fontSize: 15, lineHeight: 21, color: colors.ink }}>{i18n.t('common:crash.body')}</Text>
      <Pressable accessibilityRole="button" onPress={() => void retry()} style={{ backgroundColor: colors.bridgeDeep, borderRadius: 12, padding: 14, alignItems: 'center' }}>
        <Text style={{ color: '#fff', fontWeight: '800', fontSize: 16 }}>{i18n.t('common:actions.tryAgain')}</Text>
      </Pressable>
      <Text style={{ fontSize: 15, lineHeight: 21, color: colors.ink, fontWeight: '700' }}>{i18n.t('common:crash.danger')}</Text>
      {([['tel:911', 'crisis:lines.call911.title', colors.coralDeep], ['tel:988', 'crisis:lines.call988.title', colors.plum]] as const).map(([url, key, color]) => (
        <Pressable key={url} accessibilityRole="button" onPress={() => void Linking.openURL(url).catch(() => {})} style={{ backgroundColor: color, borderRadius: 12, padding: 14, alignItems: 'center' }}>
          <Text style={{ color: '#fff', fontWeight: '800', fontSize: 16 }}>{i18n.t(key)}</Text>
        </Pressable>
      ))}
    </ScrollView>
  );
}

/**
 * The web's header keeps room for a small button on the right, and Easy view's Home button is three times that: the
 * button covered the end of the screen's title ("Listos ante una sobre…" under "Inicio"). There the title gives way to
 * the button and takes a second line when it needs one, so the whole name can be read. A phone's own header already
 * shortens a title that doesn't fit beside its buttons.
 */
const easyHeaderRoom =
  Platform.OS === 'web'
    ? ({
        // The header's own title (the same words, size and heading role), allowed its second line.
        headerTitle: (props: HeaderTitleProps) => <HeaderTitle {...props} numberOfLines={2} />,
        headerTitleContainerStyle: { flexShrink: 1, marginEnd: 8 },
        headerRightContainerStyle: { flexBasis: 'auto' },
      } as object)
    : {};

/** The app's screens. Keyed by the white label (BrandProvider) so every screen redraws in the new colors. */
function AppStack() {
  const { t } = useTranslation();
  const { on: easy } = useEasyView();
  return (
    <Stack
      // Family screens (tabs, tools) wait for the real family and start over when it changes: their forms copy
      // store data into their own state, and the store starts from demo data while it loads.
      screenLayout={familyScreenLayout}
      screenOptions={({ navigation, route }) => ({
        headerStyle: { backgroundColor: colors.bg },
        headerShadowVisible: false,
        headerTintColor: colors.bridgeDeep,
        headerTitleStyle: { fontWeight: '800', color: colors.ink, ...(easy ? { fontSize: 21 } : {}) },
        headerBackTitle: t('actions.back'),
        contentStyle: { backgroundColor: colors.bg },
        // Reloaded on a tool's page on the web: nothing is behind it to go back to, so home instead.
        ...(Platform.OS === 'web' && !navigation.canGoBack() ? { headerLeft: () => <WebHomeButton label={t('actions.back')} href="/" /> } : {}),
        // Easy view: a screen outside its three tabs (opened from a notification or a link) has a big way Home.
        ...(easy && route.name.startsWith('tools/') ? { headerRight: () => <EasyHomeButton /> } : {}),
        ...(easy && route.name.startsWith('tools/') ? easyHeaderRoom : {}),
      })}
    >
      <Stack.Screen name="(tabs)" options={{ headerShown: false }} />
      <Stack.Screen name="welcome" options={{ headerShown: false, animation: 'fade' }} />
      <Stack.Screen name="offline" options={{ headerShown: false, animation: 'fade' }} />
      <Stack.Screen name="onboarding" options={{ headerShown: false, animation: 'fade' }} />
      <Stack.Screen name="pending" options={{ headerShown: false, animation: 'fade' }} />
      <Stack.Screen name="join/[code]" options={{ headerShown: false, animation: 'fade' }} />
      <Stack.Screen name="connect/[code]" options={{ headerShown: false, animation: 'fade' }} />
      <Stack.Screen name="pro" options={{ headerShown: false, animation: 'fade' }} />
      <Stack.Screen name="admin" options={{ headerShown: false }} />
      <Stack.Screen name="tools/crisis" options={{ presentation: 'modal' }} />
    </Stack>
  );
}

export default function RootLayout() {
  return (
    <SafeAreaProvider>
      <KeyboardProvider>
      <QueryProvider>
      <FamilyProvider>
        <ProProvider>
        <EasyViewProvider>
        <StatusBar style="dark" />
        <AiConsentProvider>
        <BrandProvider>
        {(brandKey) => <AppStack key={brandKey} />}
        </BrandProvider>
        </AiConsentProvider>
        <Gate />
        {/* A tapped notification opens what it's about, once the account is loaded and the gate has settled. */}
        <NotificationTaps />
        <SwitchesAndUsage />
        <DemoSiteBridge />
        </EasyViewProvider>
        </ProProvider>
      </FamilyProvider>
      </QueryProvider>
      </KeyboardProvider>
    </SafeAreaProvider>
  );
}

const styles = StyleSheet.create({
  splash: { backgroundColor: colors.bg, alignItems: 'center', justifyContent: 'center', gap: 16 },
  // At the top: lower down it sat over the composer on Chat and Coach, with what was typed underneath.
  banner: { position: 'absolute', top: 100, left: 16, right: 16, backgroundColor: colors.coralDeep, borderRadius: 12, padding: 12 },
  bannerText: { color: '#fff', fontWeight: '700', fontSize: 13, textAlign: 'center' },
  waiting: { backgroundColor: colors.bridgeDeep },
});
