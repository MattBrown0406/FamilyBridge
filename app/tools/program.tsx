import { Ionicons } from '@expo/vector-icons';
import { Stack, router } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { Pressable, View } from 'react-native';
import { usePlus } from '@/components/PlusUpsell';
import { useTogether } from '@/components/together/useTogether';
import { Avatar, Body, Button, Card, Empty, H2, Intro, Label, Row, Screen, Section, Small } from '@/components/ui';
import { daysBetween, fmtWhen } from '@/lib/dates';
import { doneBy, lessonOfWeek, lessonOpen, LESSONS, trackFor } from '@/lib/together';
import { useFamily } from '@/store/FamilyStore';
import { colors, space } from '@/theme';

/** The family program: one short lesson a week, done together, then practiced for a week. */
export default function Program() {
  const { t } = useTranslation('together');
  const { t: tp } = useTranslation('program');
  const { state, me, member, update } = useFamily();
  const { lovedName, helper } = useTogether();
  const plus = usePlus();
  const track = trackFor(state.stage);
  const week = lessonOfWeek(state);
  const lesson = (k: string, f: string) => tp(`tracks.${track}.lessons.${k}.${f}`, { name: lovedName });

  if (!helper) {
    return (
      <Screen>
        <Stack.Screen options={{ title: t('program.title') }} />
        <Empty icon="school" title={t('program.title')} body={me.role === 'recovery' ? t('program.forRecovery') : t('program.helpersOnly', { name: lovedName })} />
      </Screen>
    );
  }

  const open = (k: string) => router.push({ pathname: '/tools/lesson/[key]', params: { key: k } });
  const Done = ({ k }: { k: string }) => {
    const who = doneBy(state, k);
    return who.length ? (
      <Row style={{ gap: 4 }}>
        {who.map((id) => <Avatar key={id} member={member(id)} size={20} />)}
      </Row>
    ) : null;
  };

  return (
    <Screen>
      <Stack.Screen options={{ title: t('program.title') }} />
      <Intro icon="school" color={colors.bridge}>
        {tp(`tracks.${track}.intro`, { name: lovedName })} {t('program.intro')}
      </Intro>
      {state.programStartedAt ? (
        <Small>{t('program.started', { week: Math.max(1, Math.floor(daysBetween(new Date(state.programStartedAt), new Date()) / 7) + 1), when: fmtWhen(state.programStartedAt) })}</Small>
      ) : (
        <Button icon="play" title={t('program.start')} onPress={() => update((s) => ({ ...s, programStartedAt: new Date().toISOString() }))} />
      )}

      <Section title={t('program.thisWeek')}>
        <Pressable accessibilityRole="button" onPress={() => open(week)}>
          <Card tint={colors.bridgeSoft} style={{ gap: space(2) }}>
            <Label>{tp(`tracks.${track}.title`)}</Label>
            <H2 style={{ fontSize: 18 }}>{lesson(week, 'title')}</H2>
            <Body>{lesson(week, 'summary')}</Body>
            <Row style={{ justifyContent: 'space-between' }}>
              <Small>{t('program.minutes', { count: Number(lesson(week, 'minutes')) || 5 })}</Small>
              <Done k={week} />
            </Row>
          </Card>
        </Pressable>
      </Section>

      <Section title={t('program.lessons')}>
        {LESSONS[track].map((k, i) => {
          const unlocked = lessonOpen(track, k, plus);
          const mineDone = doneBy(state, k).length > 0;
          return (
            <Pressable key={k} accessibilityRole="button" onPress={() => open(k)}>
              <Card style={{ flexDirection: 'row', alignItems: 'center', gap: space(3) }}>
                <View style={{ width: 30, height: 30, borderRadius: 15, alignItems: 'center', justifyContent: 'center', backgroundColor: mineDone ? colors.sageSoft : colors.bg }}>
                  {mineDone ? <Ionicons name="checkmark" size={16} color={colors.sage} /> : <Small style={{ fontWeight: '800', color: colors.ink }}>{i + 1}</Small>}
                </View>
                <View style={{ flex: 1, gap: 2 }}>
                  <Body style={{ fontWeight: '700' }}>{lesson(k, 'title')}</Body>
                  <Small numberOfLines={1}>{lesson(k, 'summary')}</Small>
                </View>
                {unlocked ? <Done k={k} /> : <Ionicons name="lock-closed" size={16} color={colors.sunrise} accessibilityLabel={t('program.locked')} />}
              </Card>
            </Pressable>
          );
        })}
      </Section>
      <Small>{t('program.safety')}</Small>
    </Screen>
  );
}
