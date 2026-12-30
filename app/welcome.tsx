import { LinearGradient } from 'expo-linear-gradient';
import { useEffect, useRef, useState } from 'react';
import * as Linking from 'expo-linking';
import { Alert, Image, Platform, Linking as RNLinking, StyleSheet, Text, View } from 'react-native';
import { KeyboardAwareScrollView } from 'react-native-keyboard-controller';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useTranslation } from 'react-i18next';
import { Button, Card, Field, Row, Small } from '@/components/ui';
import { dataSafetyUrl, PRIVACY_URL, TERMS_URL } from '@/lib/legal';
import { APP_STORE_URL, APP_WEB_URL } from '@/lib/links';
import { readPendingConnect, readPendingInvite } from '@/lib/pendingConnect';
import { CONFIRM_EMAIL, friendlyAuthError } from '@/lib/authErrors';
import { CONFIRM_REDIRECT } from '@/lib/confirmLink';
import { supabase } from '@/lib/supabase';
import { useFamily } from '@/store/FamilyStore';
import { colors, radius, space } from '@/theme';
import { ChoicePressable } from '@/components/ChoicePressable';
import { EmergencyFooter } from '@/components/safety/EmergencyFooter';

/**
 * The Terms and Privacy links: a real link on the web (an <a> with its own tab stop, opened with Enter, in a new tab),
 * a tap that opens the browser on a phone.
 */
const legalLink = (url: string) =>
  Platform.OS === 'web' ? ({ href: url, hrefAttrs: { target: '_blank', rel: 'noopener noreferrer' } } as object) : { onPress: () => void RNLinking.openURL(url) };

export default function Welcome() {
  const { t, i18n } = useTranslation('auth');

  const disclosureUrl = dataSafetyUrl(
    i18n.resolvedLanguage || i18n.language
  );

  const openDataSafety = async () => {
    try {
      await RNLinking.openURL(disclosureUrl);
    } catch {
      Alert.alert(
        t('welcome.dataSafety'),
        t('welcome.dataSafetyOpenError'),
      );
    }
  };
  const { signIn, signUp, startDemo } = useFamily();
  const [tab, setTab] = useState<'signup' | 'signin'>('signup');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  // The email waiting for its confirmation link (just signed up, or a sign-in the server refused until it's confirmed).
  const [unconfirmed, setUnconfirmed] = useState<string | null>(null);
  // Opened from a family invite link: say so, and that the code is saved for after sign-up.
  const [invite, setInvite] = useState<string | null>(null);
  // Or a practice's connect link. Either way, on the web, offer the phone app they were probably sent here to get.
  const [connect, setConnect] = useState<string | null>(null);
  useEffect(() => {
    void readPendingInvite().then(setInvite);
    void readPendingConnect().then(setConnect);
  }, []);

  // Password reset: Supabase emails a link that opens the app on /reset-password.
  const forgot = async () => {
    if (!supabase) return;
    setMsg(null);
    if (!email.includes('@')) return setMsg(t('welcome.forgotNeedsEmail'));
    setBusy(true);
    // The web reset page on every platform (Nov 26): an app-only address (familybridge://) fails in mail apps' built-in
    // browsers and on computers; the web page works in any browser, and the new password works in the app.
    const { error } = await supabase.auth.resetPasswordForEmail(email.trim(), { redirectTo: `${APP_WEB_URL}/reset-password` });
    setBusy(false);
    if (error) setMsg(friendlyAuthError(error.message));
    else setNote(t('welcome.forgotSent', { email: email.trim() }));
  };

  // A new confirmation link, when the first didn't come (spam, a slow mail server) or expired. The newest link works.
  const resend = async () => {
    if (!supabase || !unconfirmed || busy) return;
    setBusy(true);
    setMsg(null);
    const { error } = await supabase.auth.resend({ type: 'signup', email: unconfirmed, options: { emailRedirectTo: CONFIRM_REDIRECT } });
    setBusy(false);
    if (error) setMsg(friendlyAuthError(error.message));
    else setNote(t('welcome.resent', { email: unconfirmed }));
  };

  // The button's own checks, also for Enter in the password field (which bypassed them): one request at a time, and
  // only with an email and a long enough password. The ref also holds off a second Enter before the re-render.
  const submitting = useRef(false);
  const canSubmit = email.includes('@') && password.length >= (tab === 'signup' ? 8 : 1);
  const submit = async () => {
    if (busy || submitting.current || !canSubmit) return;
    submitting.current = true;
    setBusy(true);
    setMsg(null);
    try {
      const err = tab === 'signup' ? await signUp(email, password) : await signIn(email, password);
      if (err === CONFIRM_EMAIL) {
        setUnconfirmed(email.trim());
        setNote(t('welcome.confirmEmail', { email: email.trim() }));
      } else if (err) {
        setMsg(err);
        if (err === t('errors.emailNotConfirmed')) setUnconfirmed(email.trim());
      }
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  };

  return (
    <LinearGradient colors={[colors.bridgeDeep, colors.bridge, '#2E8B8B']} style={{ flex: 1 }}>
      <SafeAreaView style={{ flex: 1 }}>
        {/* Keeps the focused field and the button above the keyboard on small phones, as Screen does. */}
        <KeyboardAwareScrollView contentContainerStyle={styles.wrap} keyboardShouldPersistTaps="handled" bottomOffset={24}>
          <Image source={require('../assets/logo.png')} style={styles.logo} accessibilityLabel={t('common:appName')} />
          <Text style={styles.title}>{t('common:appName')}</Text>
          <Text style={styles.tag}>{t('welcome.tagline')}</Text>

          {invite ? (
            <Card style={[styles.card, { gap: 4 }]}>
              <Text style={{ fontWeight: '800', color: colors.ink, fontSize: 16 }}>{t('welcome.invited')}</Text>
              <Small style={{ color: colors.ink }}>{t('welcome.invitedSub', { code: invite })}</Small>
            </Card>
          ) : null}
          {connect ? (
            <Card style={{ gap: 4, backgroundColor: colors.bridgeSoft, borderColor: 'transparent' }}>
              <Text style={{ fontWeight: '800', color: colors.ink, fontSize: 16 }}>{t('welcome.connecting')}</Text>
              <Small style={{ color: colors.ink }}>{t('welcome.connectingSub', { code: connect })}</Small>
            </Card>
          ) : null}
          {Platform.OS === 'web' ? <Button kind="secondary" icon="logo-apple" title={t('welcome.getApp')} onPress={() => void RNLinking.openURL(APP_STORE_URL)} /> : null}
          {supabase ? (
          <Card style={styles.card}>
            {/* Pressables, not Text with onPress: on the web only these get a tab stop and answer Enter (and Space, which
                react-native-web gives buttons alone, through ChoicePressable). */}
            <View style={styles.tabs} role="tablist">
              {(['signup', 'signin'] as const).map((k) => (
                <ChoicePressable key={k} role="tab" aria-selected={tab === k} onPress={() => { setTab(k); setMsg(null); setNote(null); }} style={[styles.tab, tab === k && styles.tabOn]}>
                  <Text style={[styles.tabText, tab === k && styles.tabTextOn]}>{k === 'signup' ? t('welcome.createAccount') : t('welcome.signIn')}</Text>
                </ChoicePressable>
              ))}
            </View>
            <Field label={t('welcome.email')} value={email} onChangeText={setEmail} autoCapitalize="none" keyboardType="email-address" autoComplete="email" textContentType="emailAddress" />
            <Field label={t('welcome.password')} value={password} onChangeText={setPassword} secureTextEntry autoComplete={tab === 'signup' ? 'new-password' : 'current-password'} textContentType={tab === 'signup' ? 'newPassword' : 'password'} placeholder={tab === 'signup' ? t('welcome.passwordHint') : undefined} onSubmitEditing={submit} />
            {tab === 'signup' && password.length > 0 && password.length < 8 ? <Small>{t('welcome.passwordHint')}</Small> : null}
            {msg ? <Small style={{ color: colors.coralDeep }}>{msg}</Small> : null}
            {note ? <Small style={{ color: colors.sageDeep }}>{note}</Small> : null}
            <Button title={busy ? t('common:actions.oneMoment') : tab === 'signup' ? t('welcome.createAccount') : t('welcome.signIn')} onPress={submit} disabled={busy || !canSubmit} />
            {unconfirmed && unconfirmed === email.trim() ? <Button small kind="secondary" icon="mail" title={t('welcome.resend')} onPress={resend} disabled={busy} /> : null}
            {tab === 'signin' ? <Button small kind="ghost" title={t('welcome.forgot')} onPress={forgot} disabled={busy} /> : null}
            <Small style={{ textAlign: 'center' }}>
              {t('welcome.agree')}{' '}
              <Text role="link" style={styles.link} {...legalLink(TERMS_URL)}>{t('welcome.terms')}</Text>
              {' · '}
              <Text role="link" style={styles.link} {...legalLink(PRIVACY_URL)}>{t('welcome.privacy')}</Text>
              <Text accessible={false} aria-hidden={true}>
                {' · '}
              </Text>
              <Text
                role="link"
                accessibilityLabel={t('welcome.dataSafetyAccessibility')}
                style={styles.link}
                {...(Platform.OS === 'web'
                  ? legalLink(disclosureUrl)
                  : { onPress: openDataSafety })}
              >
                {t('welcome.dataSafety')}
              </Text>
            </Small>
          </Card>
          ) : null}

          <Text style={styles.demoLabel}>{t('pro:welcome.demoLabel')}</Text>
          <Row style={{ flexWrap: 'wrap', justifyContent: 'center', gap: 10 }}>
            <Button title={t('pro:welcome.demoFamily')} kind="secondary" icon="home" onPress={() => startDemo('family')} />
            <Button title={t('pro:welcome.demoPro')} kind="secondary" icon="briefcase" onPress={() => startDemo('pro')} />
            {process.env.EXPO_PUBLIC_DEMO_ONLY === '1' && process.env.EXPO_PUBLIC_DEMO_SITE !== '1' ? <Button title={t('pro:welcome.demoAdmin')} kind="secondary" icon="shield-half" onPress={() => startDemo('admin')} /> : null}
          </Row>
          <View style={{ marginTop: 16 }}>
            <EmergencyFooter onDark />
          </View>
        </KeyboardAwareScrollView>
      </SafeAreaView>
    </LinearGradient>
  );
}

const styles = StyleSheet.create({
  link: { color: colors.bridgeDeep, fontWeight: '700', textDecorationLine: 'underline' },
  wrap: { padding: space(5), paddingTop: space(12), alignItems: 'center', gap: space(2), width: '100%', maxWidth: 480, alignSelf: 'center' },
  logo: { width: 88, height: 88, marginBottom: space(2) },
  title: { color: '#fff', fontSize: 34, fontWeight: '900', letterSpacing: -1 },
  tag: { color: 'rgba(255,255,255,0.88)', fontSize: 16, textAlign: 'center', lineHeight: 23, marginBottom: space(4) },
  card: { width: '100%', gap: space(3), borderRadius: radius.lg, padding: space(5) },
  tabs: { flexDirection: 'row', backgroundColor: colors.bg, borderRadius: 999, padding: 4 },
  tab: { flex: 1, paddingVertical: 9, borderRadius: 999, overflow: 'hidden' },
  tabOn: { backgroundColor: colors.card },
  tabText: { textAlign: 'center', fontWeight: '700', color: colors.muted },
  tabTextOn: { color: colors.bridgeDeep },
  demoLabel: { color: 'rgba(255,255,255,0.85)', fontWeight: '700', fontSize: 13, marginTop: space(5), marginBottom: space(1) },
  foot: { color: 'rgba(255,255,255,0.75)', fontSize: 12, textAlign: 'center', marginTop: space(6) },
});
