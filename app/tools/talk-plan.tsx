import { Stack, router } from 'expo-router';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { Button, Card, Chips, Empty, Field, Intro, Label, Screen, Small } from '@/components/ui';
import { memberRelation } from '@/lib/labels';
import { limitTyped } from '@/lib/limits';
import { familyMembers } from '@/lib/scores';
import { armAutoSend, planQuestion, saveTalkPlan, TALK_GOALS, type TalkGoal } from '@/lib/talk';
import { useFamily } from '@/store/FamilyStore';
import { colors, space } from '@/theme';

const TOPIC_MAX = 300;

/** Before a hard talk: who, what about, what they want from it. The AI Coach answers with a short plan (in the Coach). */
export default function TalkPlan() {
  const { t } = useTranslation('talk');
  const { me } = useFamily();
  // A family helper's tool (the Talk tab and the Coach's buttons never offer it to the person in recovery): opened by
  // its address, it says so, as Practice does.
  if (me.role === 'recovery') {
    return (
      <Screen>
        <Stack.Screen options={{ title: t('plan.title') }} />
        <Empty icon="chatbubbles-outline" title={t('forHelpers.title')} body={t('forHelpers.body')} />
      </Screen>
    );
  }
  return <TalkPlanForm />;
}

function TalkPlanForm() {
  const { t } = useTranslation('talk');
  const { state, me, session } = useFamily();
  const people = familyMembers(state).filter((p) => p.id !== me.id);
  const defaultWho = people.find((p) => p.role === 'recovery')?.id ?? 'other';
  const [picked, setPicked] = useState<string>(defaultWho);
  // The family can load after the first render: a choice from the demo data falls back to the loved one.
  const who = picked === 'other' || people.some((p) => p.id === picked) ? picked : defaultWho;
  const [topic, setTopic] = useState('');
  const [goal, setGoal] = useState<TalkGoal | null>(null);
  const [worry, setWorry] = useState('');
  const whoMember = people.find((p) => p.id === who);
  const whoName = whoMember ? `${whoMember.name} (${memberRelation(whoMember, t)})` : t('live:someoneElse');

  // One plan per tap: the save is awaited before leaving, and a second tap meanwhile would send it twice.
  const going = useRef(false);
  const make = async () => {
    if (!goal || !topic.trim() || going.current) return;
    going.current = true;
    // The demo has no family id: the plan is kept under 'demo' (Live Coaching's sample reads the same).
    const plan = { familyId: state.familyId ?? 'demo', talkingTo: who, topic: topic.trim(), goal, worry: worry.trim(), at: Date.now() };
    await saveTalkPlan(session?.user.id ?? 'demo', plan);
    router.dismissTo({ pathname: '/coach', params: { send: armAutoSend(planQuestion(t, plan, whoName)) } });
    setTimeout(() => { going.current = false; }, 1500);
  };

  return (
    <Screen>
      <Stack.Screen options={{ title: t('plan.title') }} />
      <View style={{ gap: space(4) }}>
        <Intro icon="map" color={colors.plum}>
          {t('plan.intro')}
        </Intro>
        <Card style={{ gap: space(3) }}>
          <Label>{t('plan.who')}</Label>
          <Chips options={[...people.map((p) => p.id), 'other']} value={who} onChange={setPicked} labels={{ ...Object.fromEntries(people.map((p) => [p.id, p.name])), other: t('live:someoneElse') }} />
          <Field label={t('plan.topic')} value={topic} onChangeText={(v) => setTopic(limitTyped(topic, v, TOPIC_MAX))} placeholder={t('plan.topicPlaceholder')} multiline />
          <Label>{t('plan.goal')}</Label>
          <Chips options={TALK_GOALS} value={goal} onChange={setGoal} labels={Object.fromEntries(TALK_GOALS.map((g) => [g, t(`plan.goals.${g}`)]))} />
          <Field label={t('plan.worry')} value={worry} onChangeText={(v) => setWorry(limitTyped(worry, v, TOPIC_MAX))} placeholder={t('plan.worryPlaceholder')} multiline />
        </Card>
        <Button icon="sparkles" title={t('plan.make')} disabled={!goal || !topic.trim()} onPress={make} />
        <Small>{t('plan.kept')}</Small>
        <Small>{t('plan.after')}</Small>
      </View>
    </Screen>
  );
}
