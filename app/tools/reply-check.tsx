import { Stack, router } from 'expo-router';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { Button, Card, Chips, Field, Intro, Label, Screen, Small } from '@/components/ui';
import { memberRelation } from '@/lib/labels';
import { limitTyped } from '@/lib/limits';
import { familyMembers } from '@/lib/scores';
import { armAutoSend, replyQuestion } from '@/lib/talk';
import { useFamily } from '@/store/FamilyStore';
import { colors, space } from '@/theme';

const MAX = 600;

/** Before sending a text: what they wrote and the reply, checked by the AI Coach. FamilyBridge sends nothing itself. */
export default function ReplyCheck() {
  const { t } = useTranslation('talk');
  const { state, me } = useFamily();
  const people = familyMembers(state).filter((p) => p.id !== me.id);
  const defaultWho = people.find((p) => p.role === 'recovery')?.id ?? 'other';
  const [picked, setPicked] = useState<string>(defaultWho);
  const who = picked === 'other' || people.some((p) => p.id === picked) ? picked : defaultWho;
  const [theirs, setTheirs] = useState('');
  const [mine, setMine] = useState('');
  const whoMember = people.find((p) => p.id === who);
  const whoName = whoMember ? `${whoMember.name} (${memberRelation(whoMember, t)})` : t('live:someoneElse');
  const going = useRef(false);
  const check = () => {
    if (!mine.trim() || going.current) return;
    going.current = true;
    setTimeout(() => { going.current = false; }, 1500);
    router.dismissTo({ pathname: '/coach', params: { ask: replyQuestion(t, whoName, theirs, mine), send: armAutoSend() } });
  };
  return (
    <Screen>
      <Stack.Screen options={{ title: t('reply.title') }} />
      <View style={{ gap: space(4) }}>
        <Intro icon="chatbox-ellipses" color={colors.plum}>
          {t('reply.intro')}
        </Intro>
        <Card style={{ gap: space(3) }}>
          <Label>{t('reply.who')}</Label>
          <Chips options={[...people.map((p) => p.id), 'other']} value={who} onChange={setPicked} labels={{ ...Object.fromEntries(people.map((p) => [p.id, p.name])), other: t('live:someoneElse') }} />
          <Field label={t('reply.theirs')} value={theirs} onChangeText={(v) => setTheirs(limitTyped(theirs, v, MAX))} placeholder={t('reply.theirsPlaceholder')} multiline />
          <Field label={t('reply.mine')} value={mine} onChangeText={(v) => setMine(limitTyped(mine, v, MAX))} placeholder={t('reply.minePlaceholder')} multiline />
        </Card>
        <Button icon="checkmark-done" title={t('reply.check')} disabled={!mine.trim()} onPress={check} />
        <Small>{t('reply.note')}</Small>
      </View>
    </Screen>
  );
}
