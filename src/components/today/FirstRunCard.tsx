import { Ionicons } from '@expo/vector-icons';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Text, View } from 'react-native';
import { usePlus } from '@/components/PlusUpsell';
import { Body, Button, Card, Label, Row, Small } from '@/components/ui';
import { looksLikeCrisis } from '@/lib/coach';
import { clearFirstRun, markFirstRunAsked, milestone, readFirstRun, type FirstRun } from '@/lib/firstRun';
import { useFreeAi } from '@/lib/freeAi';
import { clip } from '@/lib/limits';
import { armAutoSend, TALK_QUESTION_MAX } from '@/lib/talk';
import { useFamily } from '@/store/FamilyStore';
import { colors, radius, space } from '@/theme';

/**
 * The first thing on Today after sign-up (7.0, "useful for one person first"): words and a plan for what they said is
 * happening, for this one person, with nobody else needed. Their own words can go to the Coach for an answer of their
 * own (the free questions, or Plus); inviting the family is offered after, never required. Kept until "Got it".
 */
export function FirstRunCard() {
  const { t } = useTranslation('firstRun');
  const { state, mode } = useFamily();
  const plus = usePlus();
  // The Coach button shows only while a question is known to be left (unknown counts as none): it never leads to a paywall.
  const coach = useFreeAi('coach', plus);
  const [run, setRun] = useState<FirstRun | null>(null);
  const familyId = state.familyId;
  useFocusEffect(
    useCallback(() => {
      let live = true;
      void readFirstRun(familyId).then((r) => {
        if (!live) return;
        setRun(r);
        if (r) milestone('first_plan_seen');
      });
      return () => {
        live = false;
      };
    }, [familyId]),
  );
  if (mode !== 'synced' || !run || !familyId) return null;
  const s = run.situation;
  const self = s === 'inRecovery';
  const danger = s === 'scary' || (!!run.text && looksLikeCrisis(run.text));
  const canAsk = !!run.text.trim() && (plus || (coach.left ?? 0) > 0);
  const ask = () => {
    const q = t('plan.askPrompt', { situation: t(`situations.${s}.title`), text: run.text.trim() });
    milestone('first_plan_coach');
    void markFirstRunAsked(familyId);
    setRun({ ...run, asked: true });
    router.push({ pathname: '/(tabs)/coach', params: { send: armAutoSend(clip(q, TALK_QUESTION_MAX)) } });
    if (looksLikeCrisis(run.text)) router.push('/tools/crisis');
  };
  const done = () => {
    milestone('first_plan_done');
    setRun(null);
    void clearFirstRun();
  };
  const wordsLabel = s === 'myself' ? 'plan.wordsLabelSelf' : self ? 'plan.wordsLabelFamily' : 'plan.wordsLabel';
  return (
    <Card tint={colors.sunriseSoft} style={{ gap: space(3), borderColor: `${colors.sunrise}66` }}>
      <Label>{t('plan.label')}</Label>
      {danger ? (
        <View style={{ gap: space(2), padding: space(3), borderRadius: radius.md, backgroundColor: colors.coralSoft }}>
          <Small style={{ color: colors.coralDeep, fontWeight: '700' }}>{t('plan.danger')}</Small>
          <Button small kind="danger" icon="call" title={t('plan.dangerButton')} onPress={() => router.push('/tools/crisis')} style={{ alignSelf: 'flex-start' }} />
        </View>
      ) : null}
      <View style={{ gap: space(1.5) }}>
        <Small style={{ fontWeight: '700', color: colors.sunriseDeep }}>{t(wordsLabel)}</Small>
        <Body style={{ fontStyle: 'italic' }}>“{t(`plan.situations.${s}.words`)}”</Body>
      </View>
      <View style={{ gap: space(2) }}>
        <Small style={{ fontWeight: '700', color: colors.sunriseDeep }}>{t('plan.stepsLabel')}</Small>
        {(['s1', 's2', 's3'] as const).map((k, i) => (
          <Row key={k} style={{ alignItems: 'flex-start' }}>
            <View style={{ width: 24, height: 24, borderRadius: 12, backgroundColor: colors.sunrise, alignItems: 'center', justifyContent: 'center' }}>
              <Text style={{ color: '#fff', fontWeight: '800', fontSize: 13 }}>{i + 1}</Text>
            </View>
            <Body style={{ flex: 1 }}>{t(`plan.situations.${s}.${k}`)}</Body>
          </Row>
        ))}
      </View>
      {run.text.trim() ? (
        <View style={{ gap: space(2) }}>
          {run.asked ? (
            <>
              <Small style={{ color: colors.ink }}>{t('plan.asked')}</Small>
              <Button small kind="secondary" icon="chatbubbles" title={t('plan.openCoach')} onPress={() => router.push('/(tabs)/coach')} style={{ alignSelf: 'flex-start' }} />
            </>
          ) : canAsk ? (
            <>
              <Button small icon="sparkles" title={t('plan.ask')} onPress={ask} style={{ alignSelf: 'flex-start' }} />
              <Small>{t('plan.askHint')}</Small>
            </>
          ) : null}
        </View>
      ) : null}
      <View style={{ gap: space(2), borderTopWidth: 1, borderTopColor: `${colors.sunrise}44`, paddingTop: space(3) }}>
        <Row style={{ alignItems: 'flex-start' }}>
          <Ionicons name="people" size={18} color={colors.sunriseDeep} />
          <Small style={{ flex: 1, color: colors.ink }}>{t(self ? 'plan.aloneRecovery' : 'plan.alone')}</Small>
        </Row>
        <Row style={{ gap: space(2), flexWrap: 'wrap' }}>
          <Button small kind="secondary" icon="person-add" title={t('plan.inviteButton')} onPress={() => router.push('/tools/family')} />
          <Button small kind="ghost" icon="checkmark" title={t('plan.done')} onPress={done} />
        </Row>
      </View>
    </Card>
  );
}
