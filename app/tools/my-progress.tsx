import { Stack } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { MyProgress } from '@/components/recovery/MyProgress';
import { Screen } from '@/components/ui';

/** My progress: the person in recovery's own days, wins, trust earned back and fair money (7.0). */
export default function MyProgressScreen() {
  const { t } = useTranslation('recovery');
  return (
    <Screen>
      <Stack.Screen options={{ title: t('page.title') }} />
      <MyProgress />
    </Screen>
  );
}
