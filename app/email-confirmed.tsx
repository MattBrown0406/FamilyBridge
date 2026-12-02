import * as Linking from 'expo-linking';
import { router, Stack, useNavigation } from 'expo-router';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Platform } from 'react-native';
import { Body, Button, Card, H2, Screen } from '@/components/ui';
import { ActivityIndicator } from 'react-native';
import { confirmationFor } from '@/lib/confirmLink';
import { clearLinkFromAddress, ownParams } from '@/lib/linkAddress';
import { APP_STORE_URL } from '@/lib/links';
import { colors, space } from '@/theme';

/**
 * Where the email-confirmation link lands (app.familybridgeapp.com/email-confirmed). Opening the link is what confirms
 * the email; this page only says so and points back to the app. Nothing here signs anyone in.
 */
export default function EmailConfirmed() {
  const { t } = useTranslation('auth');
  // The link is read once, when the page opens, and its answer is kept outside this screen (confirmationFor): once the
  // sign-in is taken out of the address bar (below), the browser reports the cleaned address on any window message, and
  // a screen started over finds only that. Reading it again would turn "expired" into "confirmed".
  // A link with a one-time code is confirmed here, once; an older link (confirmed by the auth server before landing)
  // only says how it went.
  const [result, setResult] = useState<'ok' | 'expired' | null>(null);
  // This screen's own route, to take the link out of it (clearLinkFromAddress).
  const navigation = useNavigation();
  useEffect(() => {
    let on = true;
    void confirmationFor(Linking.getLinkingURL()).then((r) => on && setResult(r));
    // The link arrives with a sign-in in the address (#access_token=…&refresh_token=…, or a one-time code). This page
    // keeps none of it there: take it out of the address bar and the browser's history, so nobody using this browser
    // later finds a working sign-in there.
    clearLinkFromAddress(ownParams(navigation));
    return () => {
      on = false;
    };
  }, []);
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
