import * as Linking from 'expo-linking';
import { router, Stack } from 'expo-router';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Platform } from 'react-native';
import { Body, Button, Card, H2, Screen } from '@/components/ui';
import { ActivityIndicator } from 'react-native';
import { confirmResult, confirmTokenHash, confirmWithToken } from '@/lib/confirmLink';
import { APP_STORE_URL } from '@/lib/links';
import { colors, space } from '@/theme';

/**
 * Where the email-confirmation link lands (app.familybridgeapp.com/email-confirmed). Opening the link is what confirms
 * the email; this page only says so and points back to the app. Nothing here signs anyone in.
 */
export default function EmailConfirmed() {
  const { t } = useTranslation('auth');
  // The address the page was opened with, kept: once the sign-in is taken out of the address bar (below), the browser
  // reports the cleaned address on any window message, and reading it again would turn "expired" into "confirmed".
  const [url] = useState(() => Linking.getLinkingURL());
  // A link with a one-time code is confirmed here, once; an older link (confirmed by the auth server before landing)
  // only says how it went.
  const [token] = useState(() => confirmTokenHash(url));
  const [checked, setChecked] = useState<'ok' | 'expired' | null>(null);
  useEffect(() => {
    if (!token) return;
    let on = true;
    void confirmWithToken(token).then((r) => on && setChecked(r));
    return () => {
      on = false;
    };
  }, [token]);
  const result = token ? checked : confirmResult(url);
  // The link arrives with a sign-in in the address (#access_token=…&refresh_token=…). This page uses none of it: take it
  // out of the address bar and the browser's history, so nobody using this browser later finds a working sign-in there.
  useEffect(() => {
    if (Platform.OS === 'web' && typeof window !== 'undefined' && (window.location.hash || window.location.search)) {
      window.history.replaceState(window.history.state, '', window.location.pathname);
    }
  }, [result]);
  const web = Platform.OS === 'web';
  return (
    <Screen>
      <Stack.Screen options={{ title: t('confirmed.title') }} />
      {result === null ? <ActivityIndicator color={colors.bridge} style={{ marginTop: space(10) }} /> : (
      <Card style={{ gap: space(3) }}>
        <H2>{result === 'ok' ? t('confirmed.okTitle') : t('confirmed.expiredTitle')}</H2>
        <Body>{result === 'ok' ? t(web ? 'confirmed.okBodyWeb' : 'confirmed.okBody') : t('confirmed.expiredBody')}</Body>
        {web ? <Button icon="phone-portrait" title={t('confirmed.openApp')} onPress={() => void Linking.openURL('familybridge://').catch(() => {})} /> : null}
        <Button kind={web ? 'secondary' : 'primary'} title={t(web ? 'confirmed.signInHere' : 'confirmed.signIn')} onPress={() => router.replace('/welcome')} />
        {web ? <Button kind="ghost" icon="logo-apple" title={t('welcome.getApp')} onPress={() => void Linking.openURL(APP_STORE_URL).catch(() => {})} /> : null}
      </Card>
      )}
    </Screen>
  );
}
