import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { Pressable, View } from 'react-native';
import { useTranslation } from 'react-i18next';
import { ToolTile } from '@/components/ToolTile';
import { Avatar, Body, Card, H2, Intro, Label, Pill, Progress, Row, Screen, Section, Small } from '@/components/ui';
import { TOOLS, type ToolKey } from '@/data/tools';
import { fmtWhen, meetingIsPast } from '@/lib/dates';
import { answeringMembers, boundaryAlignment, pct } from '@/lib/scores';
import { useFamily } from '@/store/FamilyStore';
import { colors, space } from '@/theme';

export default function Plan() {
  const { t } = useTranslation('plan');
  const { state } = useFamily();
  const align = boundaryAlignment(state);
  // Only people who can answer for themselves (not removed members or no-account placeholders).
  const people = answeringMembers(state);
  const toDiscuss = state.boundaries.filter((b) => people.some((p) => b.agreements[p.id] !== 'agree'));
  const meetingPast = !!state.nextFamilyMeeting && meetingIsPast(state.nextFamilyMeeting);
  const openAgenda = state.agenda.filter((a) => !a.done).length;
  const tool = (k: ToolKey) => TOOLS.find((x) => x.key === k)!;

  return (
    <Screen>
      <Intro icon="git-network" color={colors.plum}>
        {t('intro')}
      </Intro>

      <Card>
        <Row style={{ justifyContent: 'space-between' }}>
          <View style={{ gap: 2, flex: 1 }}>
            <Label>{t('samePage.title')}</Label>
            <Small>{t('samePage.sub')}</Small>
          </View>
          <H2 style={{ fontSize: 30, color: colors.plum }}>{pct(align)}</H2>
        </Row>
        <View style={{ marginTop: space(3), gap: space(3) }}>
          <Progress value={align ?? 0} color={colors.plum} />
          <Row style={{ flexWrap: 'wrap', gap: 6 }}>
            {people.map((p) => {
              const agreed = state.boundaries.filter((b) => b.agreements[p.id] === 'agree').length;
              return (
                <Row key={p.id} style={{ gap: 6, backgroundColor: colors.bg, paddingRight: 10, borderRadius: 999 }}>
                  <Avatar member={p} size={24} />
                  <Small style={{ color: colors.ink }}>
                    {agreed}/{state.boundaries.length}
                  </Small>
                </Row>
              );
            })}
          </Row>
        </View>
      </Card>

      {toDiscuss.length ? (
        <Section title={t('needsConversation')}>
          {toDiscuss.map((b) => (
            <Pressable key={b.id} onPress={() => router.push('/tools/boundaries')}>
              <Card style={{ gap: 4 }}>
                <Pill text={t('notEveryoneAgrees')} color={colors.sunrise} icon="chatbubbles" />
                <Body>{t('ifThen', { ifText: b.ifText, thenText: b.thenText })}</Body>
              </Card>
            </Pressable>
          ))}
        </Section>
      ) : null}

      {state.nextFamilyMeeting ? (
        <Pressable onPress={() => router.push('/tools/family-meeting')}>
          <Card tint={colors.bridgeSoft} style={{ flexDirection: 'row', gap: space(3), alignItems: 'center' }}>
            <Ionicons name="people-circle" size={30} color={colors.bridge} />
            <View style={{ flex: 1 }}>
              <H2 style={{ fontSize: 15 }}>{meetingPast ? t('lastMeeting') : t('nextMeeting')}</H2>
              <Small>
                {fmtWhen(state.nextFamilyMeeting)} · {meetingPast ? t('scheduleNext') : t('agendaItems', { count: openAgenda })}
              </Small>
            </View>
            <Ionicons name="chevron-forward" size={18} color={colors.bridge} />
          </Card>
        </Pressable>
      ) : null}

      <Section title={t('ourPlan')}>
        <ToolTile tool={tool('boundaries')} badge={`${state.boundaries.length}`} />
        <ToolTile tool={tool('goals')} badge={`${state.goals.length}`} />
        <ToolTile tool={tool('relapse')} />
        <ToolTile tool={tool('meeting')} badge={openAgenda ? `${openAgenda}` : undefined} />
        <ToolTile tool={tool('aftercare')} />
      </Section>
    </Screen>
  );
}
