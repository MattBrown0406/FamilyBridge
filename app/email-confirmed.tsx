import * as Linking from 'expo-linking';
import { router, Stack } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { Platform } from 'react-native';
import { Body, Button, Card, H2, Screen } from '@/components/ui';
import { confirmResult } from '@/lib/confirmLink';
import { APP_STORE_URL } from '@/lib/links';
import { space } from '@/theme';

/**
 * Where the email-confirmation link lands (app.familybridgeapp.com/email-confirmed). Opening the link is what confirms
 * the email; this page only says so and points back to the app. Nothing here signs anyone in.
 */
export default function EmailConfirmed() {
  const { t } = useTranslation('auth');
  const url = Linking.useLinkingURL();
  const result = confirmResult(url);
  const web = Platform.OS === 'web';
  return (
    <Screen>
      <Stack.Screen options={{ title: t('confirmed.title') }} />
      <Card style={{ gap: space(3) }}>
        <H2>{result === 'ok' ? t('confirmed.okTitle') : t('confirmed.expiredTitle')}</H2>
        <Body>{result === 'ok' ? t(web ? 'confirmed.okBodyWeb' : 'confirmed.okBody') : t('confirmed.expiredBody')}</Body>
        {web ? <Button icon="phone-portrait" title={t('confirmed.openApp')} onPress={() => void Linking.openURL('familybridge://').catch(() => {})} /> : null}
        <Button kind={web ? 'secondary' : 'primary'} title={t(web ? 'confirmed.signInHere' : 'confirmed.signIn')} onPress={() => router.replace('/welcome')} />
        {web ? <Button kind="ghost" icon="logo-apple" title={t('welcome.getApp')} onPress={() => void Linking.openURL(APP_STORE_URL).catch(() => {})} /> : null}
      </Card>
    </Screen>
  );
}
