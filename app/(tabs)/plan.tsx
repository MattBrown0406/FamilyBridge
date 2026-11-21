import { Ionicons } from '@expo/vector-icons';
import { canManageFamily } from '@/lib/scores';
import { router, type Href } from 'expo-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, Text, View } from 'react-native';
import { HelpButton } from '@/components/together/HelpButton';
import { StagePicker } from '@/components/together/StagePicker';
import { useTogether } from '@/components/together/useTogether';
import { ToolTile } from '@/components/ToolTile';
import { Avatar, Body, Button, Card, type IconName, Intro, Label, Pill, Row, Screen, Section, Sheet, Small } from '@/components/ui';
import { TOOLS, type ToolKey } from '@/data/tools';
import { fmtWhen, meetingIsPast } from '@/lib/dates';
import { asksSince, currentPact, doneBy, hasSignedLatest, helpRequest, lessonOfWeek, oneVoice, signers, trackFor } from '@/lib/together';
import { useFamily } from '@/store/FamilyStore';
import { colors, space } from '@/theme';

/** Together: everything the family agrees on, and how close it is to pulling in the same direction. */
export default function Plan() {
  const { t } = useTranslation('together');
  const { t: tp } = useTranslation('program');
  const { state, me, member, mode } = useFamily();
  const { lovedName, helper, current, previous, demo } = useTogether();
  // As in StagePicker: helpers, and in a recovery-only family its approver (matches guard_family_update).
  const canSetStage = me.role === 'recovery' ? canManageFamily(me, state.members, mode === 'demo') : helper;
  const [stageOpen, setStageOpen] = useState(false);
  const pact = currentPact(state);
  const unsigned = pact ? signers(state, demo).filter((m) => !hasSignedLatest(state, m.id)) : [];
  const voice = oneVoice(asksSince(state, 7));
  const help = helper ? helpRequest(state) : undefined;
  const track = trackFor(state.stage);
  const lesson = lessonOfWeek(state);
  const lessonDone = doneBy(state, lesson);
  const openAgenda = state.agenda.filter((a) => !a.done && (me.role !== 'recovery' || !a.helpersOnly)).length;
  const earned = state.trustSteps.filter((x) => x.status === 'earned').length;
  const tool = (k: ToolKey) => TOOLS.find((x) => x.key === k)!;
  const change = current?.score != null && previous?.score != null ? current.score - previous.score : null;
  const splits = (current?.topics ?? []).filter((x) => x.kind === 'approach' && x.status !== 'aligned');

  return (
    <Screen>
      <Intro icon="people" color={colors.plum}>{t('hub.intro')}</Intro>

      <Pressable accessibilityRole="button" disabled={!canSetStage} onPress={() => setStageOpen(true)}>
        <Row style={{ justifyContent: 'space-between' }}>
          <Small>
            {t('stage.label')}: <Text style={{ fontWeight: '800', color: colors.ink }}>{t(`stage.${state.stage}.name`)}</Text>
          </Small>
          {canSetStage ? <Small style={{ color: colors.plumDeep, fontWeight: '700' }}>{t('common:actions.edit')}</Small> : null}
        </Row>
      </Pressable>

      <HelpButton />

      {help ? (
        <HubCard href="/tools/treatment-plan" icon="sunny" color={colors.sage} tint={colors.sageSoft} title={t('hub.window')} sub={t('hub.windowSub', { name: lovedName })} />
      ) : null}

      {helper ? (
        <Pressable accessibilityRole="button" onPress={() => router.push(current && current.respondents >= 3 ? '/tools/alignment' : '/tools/alignment-check')}>
          <Card style={{ gap: space(2.5) }}>
            <Row style={{ justifyContent: 'space-between', alignItems: 'flex-start' }}>
              <View style={{ flex: 1, gap: 2 }}>
                <Label>{t('hub.alignment')}</Label>
                <Small>{t('hub.alignmentSub')}</Small>
              </View>
              <View style={{ alignItems: 'flex-end' }}>
                <Text style={{ fontSize: 30, fontWeight: '900', color: colors.plumDeep }}>{current?.score ?? '—'}</Text>
                {change !== null ? <Small style={{ color: change >= 0 ? colors.sageDeep : colors.coralDeep, fontWeight: '700' }}>{t('hub.trend', { change: `${change >= 0 ? '+' : ''}${change}` })}</Small> : null}
              </View>
            </Row>
            {current && current.respondents >= 3 ? (
              splits.length ? <Small style={{ color: colors.ink }}>{t('hub.splitOn', { topics: splits.slice(0, 3).map((x) => t(`map.topic.${x.key}`)).join(' · ') })}</Small> : null
            ) : (
              <Small>{current ? t('hub.alignmentWaiting') : t('hub.alignmentEmpty')}</Small>
            )}
          </Card>
        </Pressable>
      ) : null}

      <HubCard
        href="/tools/pact"
        icon="ribbon"
        color={colors.plum}
        title={t('hub.pact')}
        sub={!pact ? t('hub.pactNone') : !hasSignedLatest(state, me.id) && signers(state, demo).some((m) => m.id === me.id) ? t('hub.pactYouToSign') : unsigned.length ? t('hub.pactWaiting', { count: unsigned.length, version: pact.version }) : t('hub.pactSigned', { version: pact.version })}
        badge={pact && !hasSignedLatest(state, me.id) ? '!' : undefined}
      />

      {helper ? (
        <HubCard
          href="/tools/ask"
          icon="hand-left"
          color={colors.plum}
          title={t('hub.oneVoice')}
          sub={voice.total ? t('hub.oneVoiceSub', { count: voice.total, together: voice.together }) : t('hub.oneVoiceNone', { name: lovedName })}
        />
      ) : null}

      {helper ? (
        <Pressable accessibilityRole="button" onPress={() => router.push({ pathname: '/tools/lesson/[key]', params: { key: lesson } })}>
          <Card tint={colors.bridgeSoft} style={{ gap: space(1.5) }}>
            <Row>
              <Ionicons name="school" size={18} color={colors.bridge} />
              <Label>{t('hub.lesson')}</Label>
            </Row>
            <Body style={{ fontWeight: '800' }}>{tp(`tracks.${track}.lessons.${lesson}.title`, { name: lovedName })}</Body>
            <Row style={{ justifyContent: 'space-between' }}>
              <Small>{t('hub.lessonDone', { count: lessonDone.length })}</Small>
              <Row style={{ gap: 2 }}>
                {lessonDone.map((id) => <Avatar key={id} member={member(id)} size={20} />)}
              </Row>
            </Row>
          </Card>
        </Pressable>
      ) : null}

      <HubCard
        href="/tools/family-meeting"
        icon="people-circle"
        color={colors.bridge}
        title={t('hub.meeting')}
        sub={
          // A meeting time that has passed is the last meeting, not the next one (see the fourth audit).
          state.nextFamilyMeeting && meetingIsPast(state.nextFamilyMeeting)
            ? `${t('plan:lastMeeting')}: ${fmtWhen(state.nextFamilyMeeting)} · ${t('plan:scheduleNext')}`
            : [state.nextFamilyMeeting ? fmtWhen(state.nextFamilyMeeting) : null, openAgenda ? t('plan:agendaItems', { count: openAgenda }) : null].filter(Boolean).join(' · ') || undefined
        }
      />

      {state.stage === 'recovery' ? (
        <HubCard href="/tools/trust" icon="trending-up" color={colors.sage} title={t('hub.trust')} sub={state.trustSteps.length ? t('hub.trustSub', { count: earned }) : t('hub.trustEmpty')} />
      ) : helper ? (
        <HubCard href="/tools/treatment-plan" icon="medkit" color={colors.sage} title={t('hub.treatment')} sub={state.treatmentPlans[0]?.data.options.length ? t('hub.treatmentSub', { name: lovedName }) : t('hub.treatmentEmpty', { name: lovedName })} />
      ) : null}

      <Section title={t('hub.moreTools')}>
        <ToolTile tool={tool('boundaries')} badge={`${state.boundaries.length}`} />
        <ToolTile tool={tool('goals')} badge={`${state.goals.length}`} />
        <ToolTile tool={tool('relapse')} />
        {state.stage === 'recovery' && helper ? <ToolTile tool={tool('treatment')} /> : null}
        {state.stage !== 'recovery' ? <ToolTile tool={tool('trust')} /> : null}
        <ToolTile tool={tool('aftercare')} />
      </Section>

      <Sheet visible={stageOpen} onClose={() => setStageOpen(false)} title={t('stage.title')}>
        <Small>{t('stage.sub')}</Small>
        <StagePicker onPicked={() => setStageOpen(false)} />
        <Button kind="ghost" title={t('common:actions.close')} onPress={() => setStageOpen(false)} />
      </Sheet>
    </Screen>
  );
}

function HubCard({ href, icon, color, title, sub, tint, badge }: { href: Href; icon: IconName; color: string; title: string; sub?: string; tint?: string; badge?: string }) {
  return (
    <Pressable accessibilityRole="button" onPress={() => router.push(href)}>
      <Card tint={tint} style={{ flexDirection: 'row', alignItems: 'center', gap: space(3) }}>
        <View style={{ width: 40, height: 40, borderRadius: 12, alignItems: 'center', justifyContent: 'center', backgroundColor: `${color}1C` }}>
          <Ionicons name={icon} size={20} color={color} />
        </View>
        <View style={{ flex: 1, gap: 2 }}>
          <Body style={{ fontWeight: '800' }}>{title}</Body>
          {sub ? <Small>{sub}</Small> : null}
        </View>
        {badge ? <Pill text={badge} color={colors.sunrise} /> : <Ionicons name="chevron-forward" size={18} color={colors.muted} />}
      </Card>
    </Pressable>
  );
}
