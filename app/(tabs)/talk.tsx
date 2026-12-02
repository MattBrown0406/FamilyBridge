import { Ionicons } from '@expo/vector-icons';
import { router, type Href } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { Fold, HubTile } from '@/components/hubs/HubParts';
import { ToolTile } from '@/components/ToolTile';
import { Body, Button, Card, type IconName, Intro, Row, Screen, Section, Small } from '@/components/ui';
import { chosenStage, TOOLS, type ToolKey } from '@/data/tools';
import { type LIVE_WAYS, liveWays, TALK_ROUTES, talkFlow, type TalkItem } from '@/lib/hubs';
import { useFamily } from '@/store/FamilyStore';
import { colors, space } from '@/theme';

/** Talk items that aren't Tools entries (they were reached from the AI Coach): their icon and color. */
const OWN: Partial<Record<TalkItem, { icon: IconName; color: () => string }>> = {
  talkPlan: { icon: 'map', color: () => colors.bridge },
  debrief: { icon: 'chatbubble-ellipses', color: () => colors.plum },
  replyCheck: { icon: 'checkmark-done', color: () => colors.sage },
};

const LIVE_ICON: Record<(typeof LIVE_WAYS)[number]['key'], IconName> = { inPerson: 'people', phone: 'call', text: 'chatbubble' };

/**
 * Talk: everything about talking, in one place and in order: before (plan it, practice it, a letter), during (Live
 * Coaching in person, on the phone or by text), after (how did it go?), and checking a message before it's sent.
 */
export default function Talk() {
  const { t } = useTranslation('hubs');
  const { state, me } = useFamily();
  const { steps, more } = talkFlow(me.role, chosenStage(state));
  const item = (k: TalkItem) => <TalkEntry key={k} k={k} />;
  // The person in recovery gets Live Coaching (in person, on the phone) and the Coach: the words say that, not the
  // helpers' whole flow (plan, look back, check a message).
  const mine = me.role === 'recovery';
  return (
    <Screen>
      <Intro icon="chatbubbles" color={colors.bridge}>{t(mine ? 'talk.introMine' : 'talk.intro')}</Intro>
      {steps.map(({ step, items }) => (
        <Section key={step} title={t(`talk.steps.${step}.title`)}>
          <Small>{t(mine && step === 'during' ? 'talk.steps.during.subMine' : `talk.steps.${step}.sub`)}</Small>
          {items.map(item)}
        </Section>
      ))}
      {/* The AI Coach has no tab in 7.0 (it is Today's front door); for anything else about a talk, it is here too. */}
      <Section title={t('talk.coach.section')}>
        <HubTile href="/coach" icon="sparkles" color={colors.plum} title={t('talk.coach.title')} blurb={t('talk.coach.blurb')} />
      </Section>
      {more.length ? <Fold title={t('talk.more', { count: more.length })}>{more.map(item)}</Fold> : null}
    </Screen>
  );
}

function TalkEntry({ k }: { k: TalkItem }) {
  const { t } = useTranslation('hubs');
  const { t: tt } = useTranslation('tools');
  const { me } = useFamily();
  if (k === 'liveCoach') {
    // Live Coaching's ways in: in person, on the phone, and (for family helpers) by text.
    return (
      <Card style={{ gap: space(3) }}>
        <Row style={{ alignItems: 'flex-start' }}>
          <View style={{ width: 44, height: 44, borderRadius: 13, alignItems: 'center', justifyContent: 'center', backgroundColor: `${colors.plum}1C` }}>
            <Ionicons name="ear" size={22} color={colors.plum} />
          </View>
          <View style={{ flex: 1, gap: 2 }}>
            <Body style={{ fontWeight: '700' }}>{tt('items.liveCoach.title')}</Body>
            <Small>{me.role === 'recovery' ? t('talk.live.blurbMine') : tt('items.liveCoach.blurb')}</Small>
          </View>
        </Row>
        <Row style={{ flexWrap: 'wrap', gap: space(2) }}>
          {liveWays(me.role).map((w) => (
            <Button key={w.key} small kind="secondary" icon={LIVE_ICON[w.key]} title={t(`talk.live.${w.key}`)} onPress={() => router.push(w.href as Href)} />
          ))}
        </Row>
      </Card>
    );
  }
  const own = OWN[k];
  if (own) return <HubTile href={TALK_ROUTES[k] as Href} icon={own.icon} color={own.color()} title={t(`talk.items.${k}.title`)} blurb={t(`talk.items.${k}.blurb`)} />;
  const tool = TOOLS.find((x) => x.key === (k as ToolKey));
  return tool ? <ToolTile tool={tool} /> : null;
}
