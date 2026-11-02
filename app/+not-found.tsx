import { router, Stack } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { Button, Intro, Screen } from '@/components/ui';

/** A mistyped or out-of-date link: says so in the app's own voice, with a way in. */
export default function NotFound() {
  const { t } = useTranslation('common');
  return (
    <Screen>
      <Stack.Screen options={{ title: t('notFound.title') }} />
      <Intro icon="compass">{t('notFound.body')}</Intro>
      <Button icon="home" title={t('notFound.home')} onPress={() => router.replace('/')} />
    </Screen>
  );
}
