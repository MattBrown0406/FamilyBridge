import { Stack, router } from 'expo-router';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { Body, Button, Card, Chips, Empty, Field, Intro, Label, Screen, Small } from '@/components/ui';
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
  const { me } = useFamily();
  // A family helper's tool (the Talk tab and the Coach's buttons never offer it to the person in recovery): opened by
  // its address, it says so, as Practice does.
  if (me.role === 'recovery') {
    return (
      <Screen>
        <Stack.Screen options={{ title: t('reply.title') }} />
        <Empty icon="chatbubbles-outline" title={t('forHelpers.title')} body={t('forHelpers.body')} />
      </Screen>
    );
  }
  return <ReplyCheckForm />;
}

function ReplyCheckForm() {
  const { t } = useTranslation('talk');
  const { state, me, mode } = useFamily();
  // The demo has no AI Coach: it starts with a sample text and shows sample feedback here (clearly labelled), so the
  // website's tour can show coaching for a text message.
  const demo = mode !== 'synced';
  const people = familyMembers(state).filter((p) => p.id !== me.id);
  const defaultWho = people.find((p) => p.role === 'recovery')?.id ?? 'other';
  const [picked, setPicked] = useState<string>(defaultWho);
  const who = picked === 'other' || people.some((p) => p.id === picked) ? picked : defaultWho;
  const [theirs, setTheirs] = useState(() => (demo ? t('reply.sampleTheirs') : ''));
  const [mine, setMine] = useState(() => (demo ? t('reply.sampleMine') : ''));
  const [sample, setSample] = useState(false);
  const whoMember = people.find((p) => p.id === who);
  const whoName = whoMember ? `${whoMember.name} (${memberRelation(whoMember, t)})` : t('live:someoneElse');
  const going = useRef(false);
  const check = () => {
    if (!mine.trim() || going.current) return;
    if (demo) return setSample(true);
    going.current = true;
    setTimeout(() => { going.current = false; }, 1500);
    router.dismissTo({ pathname: '/coach', params: { send: armAutoSend(replyQuestion(t, whoName, theirs, mine)) } });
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
        {sample ? (
          <Card tint={colors.plumSoft} style={{ gap: space(2) }}>
            <Label>{t('reply.sampleTitle')}</Label>
            <Body>{t('reply.sampleFeedback')}</Body>
            <Small>{t('reply.sampleTag')}</Small>
          </Card>
        ) : null}
        <Small>{t('reply.note')}</Small>
      </View>
    </Screen>
  );
}
