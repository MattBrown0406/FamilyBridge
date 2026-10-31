import { Ionicons } from '@expo/vector-icons';
import { router, type Href } from 'expo-router';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Text, View } from 'react-native';
import { Button, Card, Label, Row, Small } from '@/components/ui';
import { firstStep } from '@/lib/firstStep';
import { clearPendingConnect, readPendingConnect } from '@/lib/pendingConnect';
import { useFamily } from '@/store/FamilyStore';
import { colors, space } from '@/theme';

/**
 * Stage-first onboarding lands a new family on one first step, picked from where they are and what's hardest
 * (or connecting to their provider, if they entered a code). Shown to family helpers until someone starts or
 * dismisses it. Families that signed up before this (no focus, no code) don't see it.
 */
export function FirstStepCard({ helper }: { helper: boolean }) {
  const { t } = useTranslation('auth');
  const { state, update } = useFamily();
  const [code, setCode] = useState<string | null>(null);
  useEffect(() => {
    void readPendingConnect().then(setCode);
  }, []);
  if (!helper || state.firstStepDoneAt || (!state.focus && !code)) return null;
  const step = firstStep(state.stage, state.focus, code);
  const done = () => {
    // Only a code (no focus): the server may predate first_step_done_at, so just forget the code on this device.
    if (!state.focus) {
      setCode(null);
      void clearPendingConnect();
      return;
    }
    update((s) => ({ ...s, firstStepDoneAt: new Date().toISOString() }));
  };
  const start = () => {
    done();
    if (step.ask) router.push({ pathname: '/(tabs)/coach', params: { ask: t(`firstStep.ask.${step.ask}`) } });
    else router.push(step.href as Href);
  };
  return (
    <Card tint={colors.bridgeSoft} style={{ gap: space(2.5), borderColor: `${colors.bridge}55` }}>
      <Label>{t('firstStep.label')}</Label>
      <Row style={{ alignItems: 'flex-start' }}>
        <Ionicons name={step.icon} size={22} color={colors.bridge} />
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={{ fontWeight: '800', fontSize: 16, color: colors.ink }}>{t(`firstStep.steps.${step.key}.title`)}</Text>
          <Small style={{ color: colors.ink }}>{t(`firstStep.steps.${step.key}.sub`)}</Small>
        </View>
      </Row>
      <Row style={{ gap: space(2) }}>
        <Button small icon="arrow-forward" title={t('firstStep.start')} onPress={start} />
        <Button small kind="ghost" title={t('firstStep.dismiss')} onPress={done} />
      </Row>
    </Card>
  );
}
