import { Stack } from 'expo-router';
import { useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { FamilyOutcomes } from '@/components/outcomes/FamilyOutcomes';
import { Empty, Screen } from '@/components/ui';
import { useFeature } from '@/lib/featureSwitches';
import { track } from '@/lib/usage';

/** "Our progress": the family's own outcomes (alignment trend, lines held, treatment started). Linked from "What's going on". */
export default function ProgressScreen() {
  const { t } = useTranslation('outcomes');
  const on = useFeature('family_progress');
  useEffect(() => {
    if (on) track('progress_viewed');
  }, [on]);
  return (
    <Screen>
      <Stack.Screen options={{ title: t('title') }} />
      {on ? <FamilyOutcomes /> : <Empty icon="trending-up" title={t('title')} body={t('off')} />}
    </Screen>
  );
}
