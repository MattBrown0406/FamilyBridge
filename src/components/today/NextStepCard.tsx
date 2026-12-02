import { Ionicons } from '@expo/vector-icons';
import { useTranslation } from 'react-i18next';
import { Text, View } from 'react-native';
import { Button, Card, type IconName, Label, Row, Small } from '@/components/ui';
import { isCrisisStep, type NextStep } from '@/lib/nextStep';
import { colors, space, textColor } from '@/theme';

/** What the card shows for a step: a to-do's own title and words, or the step's. */
export interface StepView {
  icon: IconName;
  color: string;
  title: string;
  sub?: string;
}

/**
 * Today's ONE next step. A safety step reads "Safety first" in the crisis colors and can't be put aside. "Not now" puts
 * any other step aside for the rest of the day (it stays in "Also today"); a new family's first step is put away the way
 * its own card always did. One safety step has a way out: the one raised only by the person's own check-in note today
 * (step.okKey) offers "I'm okay", since a note about a hard time that is over reads as an emergency to the word check.
 */
export function NextStepCard({ step, view, onStart, onSkip, onOk }: { step: NextStep; view: StepView; onStart: () => void; onSkip: () => void; onOk?: () => void }) {
  const { t } = useTranslation('nextStep');
  const crisis = isCrisisStep(step);
  const tone = crisis ? colors.coral : colors.bridge;
  return (
    <Card tint={crisis ? colors.coralSoft : colors.bridgeSoft} style={{ gap: space(2.5), borderColor: `${tone}55`, borderWidth: 1.5 }}>
      <Label style={{ color: textColor(crisis ? colors.coral : colors.bridgeDeep) }}>{t(crisis ? 'safetyLabel' : 'label')}</Label>
      <Row style={{ alignItems: 'flex-start' }}>
        <View style={{ width: 40, height: 40, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: `${view.color}22` }}>
          <Ionicons name={view.icon} size={22} color={view.color} />
        </View>
        <View style={{ flex: 1, gap: 3 }}>
          <Text style={{ fontWeight: '800', fontSize: 18, color: colors.ink, lineHeight: 23 }}>{view.title}</Text>
          {view.sub ? <Small style={{ color: colors.ink }}>{view.sub}</Small> : null}
        </View>
      </Row>
      <Small>{t(`why.${step.kind}`)}</Small>
      <Row style={{ gap: space(2), flexWrap: 'wrap' }}>
        <Button small kind={crisis ? 'danger' : 'primary'} icon={crisis ? 'call' : 'arrow-forward'} title={t([`cta.${step.kind}`, 'start'])} onPress={onStart} />
        {/* A safety step has no "Not now": it stays first until it no longer applies. */}
        {crisis ? null : <Button small kind="ghost" title={t('notNow')} onPress={onSkip} />}
        {crisis && step.okKey && onOk ? <Button small kind="ghost" title={t('imOkay')} onPress={onOk} /> : null}
      </Row>
    </Card>
  );
}
