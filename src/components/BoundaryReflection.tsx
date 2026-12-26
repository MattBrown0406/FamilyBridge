import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { Body, Card, Chips, Label, Small } from '@/components/ui';
import { space } from '@/theme';

// Reflection only. None of this goes into a proposed agreement or a coach request.
export function BoundaryReflection() {
  const { t } = useTranslation('boundaries');
  const choices = ['yes', 'no', 'unsure'] as const;
  const labels = { yes: t('yes'), no: t('no'), unsure: t('unsure') };
  type Answer = (typeof choices)[number] | null;
  const [enabled, setEnabled] = useState<Answer>(null);
  const [harmed, setHarmed] = useState<Answer>(null);
  return (
    <View style={{ gap: space(2) }}>
      <Label>{t('reflection')}</Label>
      <Body>{t('enabling')}</Body>
      <Small>{t('enablingExamples')}</Small>
      <Chips options={choices} value={enabled} onChange={setEnabled} labels={labels} />
      <Body>{t('harm')}</Body>
      <Small>{t('harmExamples')}</Small>
      <Chips options={choices} value={harmed} onChange={setHarmed} labels={labels} />
      {(enabled === 'yes' || harmed === 'yes') && (
        <Card style={{ gap: space(1) }}>
          <Body style={{ fontWeight: '700' }}>{t('change')}</Body>
          <Small>{t('changeExample')}</Small>
        </Card>
      )}
      <Small>{t('reflectionNext')}</Small>
    </View>
  );
}
