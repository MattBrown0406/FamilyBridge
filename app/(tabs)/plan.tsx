import { useFeature } from '@/lib/featureSwitches';
import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, Text, View } from 'react-native';
import { Fold, HubCard } from '@/components/hubs/HubParts';
import { HelpButton } from '@/components/together/HelpButton';
import { StagePicker } from '@/components/together/StagePicker';
import { useTogether } from '@/components/together/useTogether';
import { Avatar, Body, Button, Card, Intro, Label, Pill, Row, Screen, Section, Sheet, Small, TextCol } from '@/components/ui';
import { chosenStage, TOOLS, type ToolKey } from '@/data/tools';
import { fmtWhen, meetingIsPast } from '@/lib/dates';
import { planSections, planTogether, type PlanSection, type TogetherItem } from '@/lib/hubs';
import { canManageFamily, familyMembers } from '@/lib/scores';
import { asksSince, currentPact, doneBy, hasSignedLatest, helpRequest, lessonOfWeek, oneVoice, signers, trackFor } from '@/lib/together';
import { useFamily } from '@/store/FamilyStore';
import { colors, space } from '@/theme';

/**
 * Our plan: one living document. Its sections (pact, boundaries, treatment plan, trust ladder, relapse plan, aftercare,
 * goals) come in the order that fits the family's stage; the rest fold under "More of the plan", one tap away. Each
 * section says what is there and opens its full editor (app/tools/*). Below: how the family works on it together.
 */
export default function Plan() {
  const support = useFeature('support_center');
  const programs = useFeature('family_programs');
  const { t } = useTranslation('together');
  const { t: th } = useTranslation('hubs');
  const { state, me, mode } = useFamily();
  const { lovedName, helper } = useTogether();
  // As in StagePicker: helpers, and in a recovery-only family its approver (matches guard_family_update).
  const canSetStage = me.role === 'recovery' ? canManageFamily(me, state.members, mode === 'demo') : helper;
  const [stageOpen, setStageOpen] = useState(false);
  // Order only by a stage the family chose (the starting "still using" isn't a choice; see chosenStage).
  const stage = chosenStage(state);
  const { main, more } = planSections(me.role, stage);
  const together = planTogether(me.role);
  const help = helper ? helpRequest(state) : undefined;
  const people = familyMembers(state);
  const pending = helper ? (state.pendingMembers ?? []).length : 0;

  const section = (k: PlanSection) => <PlanSectionCard key={k} k={k} lovedName={lovedName} />;

  return (
    <Screen>
      <Intro icon="document-text" color={colors.plum}>{th('plan.intro')}</Intro>

      <Pressable accessibilityRole="button" disabled={!canSetStage} onPress={() => setStageOpen(true)}>
        <Row style={{ justifyContent: 'space-between' }}>
          <Small>
            {t('stage.label')}: <Text style={{ fontWeight: '800', color: colors.ink }}>{t(`stage.${state.stage}.name`)}</Text>
          </Small>
          {canSetStage ? <Small style={{ color: colors.plumDeep, fontWeight: '700' }}>{t('common:actions.edit')}</Small> : null}
        </Row>
      </Pressable>

      {/* Who's in the circle (the Tools tab's Family Members): invite, approve, roles, settings. */}
      <Pressable accessibilityRole="button" onPress={() => router.push('/tools/family')}>
        <Card style={{ flexDirection: 'row', alignItems: 'center', gap: space(3), paddingVertical: space(3) }}>
          {/* What wraps is this group (the faces, the words, a "waiting" tag). The arrow stays beside it: in the
              wrapping row itself it dropped to a line of its own under the faces (iPhone SE, Easy view). */}
          <View style={{ flex: 1, minWidth: 0, flexDirection: 'row', flexWrap: 'wrap', rowGap: 6, alignItems: 'center', gap: space(3) }}>
            <View style={{ flexDirection: 'row' }}>
              {people.slice(0, 5).map((m, i) => (
                <View key={m.id} style={{ marginLeft: i ? -6 : 0 }}>
                  <Avatar member={m} size={26} />
                </View>
              ))}
            </View>
            <TextCol min={96}>
              <Body style={{ fontWeight: '700' }}>{th('plan.members')}</Body>
              <Small>{th('plan.membersSub', { count: people.length })}</Small>
            </TextCol>
            {pending ? <Pill text={th('plan.membersWaiting', { count: pending })} color={colors.sunrise} /> : null}
          </View>
          {pending ? null : <Ionicons name="chevron-forward" size={18} color={colors.muted} />}
        </Card>
      </Pressable>

      <HelpButton />

      {help ? (
        <HubCard href="/tools/treatment-plan" icon="sunny" color={colors.sage} tint={colors.sageSoft} title={t('hub.window')} sub={t('hub.windowSub', { name: lovedName })} />
      ) : null}

      {(mode === 'demo' || support) && <Button icon="notifications" kind="secondary" title={t('partners:support')} onPress={() => router.push('/tools/support-center')} />}
      {helper && (mode === 'demo' || programs) ? (
        <HubCard href="/tools/family-programs" icon="compass" color={colors.bridge} tint={colors.bridgeSoft}
          title={t('journey:title')} sub={t('journey:subtitle')} />
      ) : null}
      <Section title={stage ? th('plan.forStage', { stage: t(`stage.${stage}.name`) }) : th('plan.title')}>{main.map(section)}</Section>
      {more.length ? <Fold title={th('plan.more', { count: more.length })}>{more.map(section)}</Fold> : null}

      {together.length ? (
        <Section title={th('plan.together')}>
          {together.map((k) => (
            <TogetherCard key={k} k={k} lovedName={lovedName} />
          ))}
        </Section>
      ) : null}

      <Sheet visible={stageOpen} onClose={() => setStageOpen(false)} title={t('stage.title')}>
        <Small>{t('stage.sub')}</Small>
        <StagePicker onPicked={() => setStageOpen(false)} />
        <Button kind="ghost" title={t('common:actions.close')} onPress={() => setStageOpen(false)} />
      </Sheet>
    </Screen>
  );
}

const tool = (k: ToolKey) => TOOLS.find((x) => x.key === k)!;

/** One section of the plan: what is in it now, and the way into its full editor. */
function PlanSectionCard({ k, lovedName }: { k: PlanSection; lovedName: string }) {
  const { t } = useTranslation('together');
  const { t: th } = useTranslation('hubs');
  const { t: tt } = useTranslation('tools');
  const { state, me } = useFamily();
  const { demo } = useTogether();
  const def = tool(k);
  const card = (title: string, sub: string, badge?: string) => <HubCard href={def.href} icon={def.icon} color={def.color} title={title} sub={sub} badge={badge} />;
  switch (k) {
    case 'pact': {
      const pact = currentPact(state);
      const unsigned = pact ? signers(state, demo).filter((m) => !hasSignedLatest(state, m.id)) : [];
      const sub = !pact
        ? t('hub.pactNone')
        : !hasSignedLatest(state, me.id) && signers(state, demo).some((m) => m.id === me.id)
          ? t('hub.pactYouToSign')
          : unsigned.length
            ? t('hub.pactWaiting', { count: unsigned.length, version: pact.version })
            : t('hub.pactSigned', { version: pact.version });
      return card(t('hub.pact'), sub, pact && !hasSignedLatest(state, me.id) ? '!' : undefined);
    }
    case 'boundaries': {
      const n = state.boundaries.length;
      const talk = state.boundaries.filter((b) => Object.values(b.agreements).includes('discuss')).length;
      return card(tt('items.boundaries.title'), !n ? th('plan.summary.boundariesNone') : [th('plan.summary.boundaries', { count: n }), talk ? th('plan.summary.boundariesDiscuss', { count: talk }) : null].filter(Boolean).join(' · '));
    }
    case 'goals': {
      const steps = state.goals.flatMap((g) => g.steps);
      const n = state.goals.length;
      return card(tt('items.goals.title'), n ? th('plan.summary.goals', { count: n, done: steps.filter((s) => s.done).length, steps: steps.length }) : th('plan.summary.goalsNone'));
    }
    case 'treatment':
      return card(t('hub.treatment'), state.treatmentPlans[0]?.data.options.length ? t('hub.treatmentSub', { name: lovedName }) : t('hub.treatmentEmpty', { name: lovedName }));
    case 'trust': {
      const earned = state.trustSteps.filter((x) => x.status === 'earned').length;
      return card(t('hub.trust'), state.trustSteps.length ? t('hub.trustSub', { count: earned }) : t('hub.trustEmpty'));
    }
    case 'relapse': {
      const p = state.relapsePlan;
      const signs = p?.warningSigns.length ?? 0;
      const steps = p?.steps.length ?? 0;
      return card(tt('items.relapse.title'), signs || steps ? th('plan.summary.relapse', { signs, steps }) : th('plan.summary.relapseNone'));
    }
    case 'aftercare':
      return card(tt('items.aftercare.title'), tt('items.aftercare.blurb'));
  }
}

/** How the family works on the plan together (as on the Together tab): alignment, one voice, the lesson, the meeting. */
function TogetherCard({ k, lovedName }: { k: TogetherItem; lovedName: string }) {
  const { t } = useTranslation('together');
  const { t: tp } = useTranslation('program');
  const { t: tt } = useTranslation('tools');
  const { state, me, member } = useFamily();
  const { current, previous } = useTogether();
  switch (k) {
    case 'alignment': {
      const change = current?.score != null && previous?.score != null ? current.score - previous.score : null;
      const splits = (current?.topics ?? []).filter((x) => x.kind === 'approach' && x.status !== 'aligned');
      return (
        <Pressable accessibilityRole="button" onPress={() => router.push(current && current.respondents >= 3 ? '/tools/alignment' : '/tools/alignment-check')}>
          <Card style={{ gap: space(2.5) }}>
            <Row wrap style={{ justifyContent: 'space-between', alignItems: 'flex-start' }}>
              <TextCol style={{ gap: 2 }}>
                <Label>{t('hub.alignment')}</Label>
                <Small>{t('hub.alignmentSub')}</Small>
              </TextCol>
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
      );
    }
    case 'ask': {
      const voice = oneVoice(asksSince(state, 7));
      return <HubCard href="/tools/ask" icon="hand-left" color={colors.plum} title={t('hub.oneVoice')} sub={voice.total ? t('hub.oneVoiceSub', { count: voice.total, together: voice.together }) : t('hub.oneVoiceNone', { name: lovedName })} />;
    }
    case 'program': {
      const track = trackFor(state.stage);
      const lesson = lessonOfWeek(state);
      const lessonDone = doneBy(state, lesson);
      return (
        <View style={{ gap: space(2) }}>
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
          {/* The whole program (every lesson), as the Tools tab had it. */}
          <Button small kind="ghost" icon="school" title={tt('items.program.title')} onPress={() => router.push('/tools/program')} />
        </View>
      );
    }
    case 'meeting': {
      const openAgenda = state.agenda.filter((a) => !a.done && (me.role !== 'recovery' || !a.helpersOnly)).length;
      return (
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
      );
    }
  }
}
