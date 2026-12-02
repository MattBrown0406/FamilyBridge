import { useTranslation } from 'react-i18next';
import { Fold, HubTile } from '@/components/hubs/HubParts';
import { MoneyCard } from '@/components/hubs/MoneyCard';
import { WhatsGoingOnCard } from '@/components/hubs/WhatsGoingOnCard';
import { FamilyGlance } from '@/components/today/FamilyGlance';
import { useTogether } from '@/components/together/useTogether';
import { ToolTile } from '@/components/ToolTile';
import { Section, Screen, Small } from '@/components/ui';
import { chosenStage, TOOLS } from '@/data/tools';
import { useFeature } from '@/lib/featureSwitches';
import { lifeView, switchedOffOnLife, TALK_ROUTES, type LifeItem, type TalkItem, type WgoItem } from '@/lib/hubs';
import { PROGRESS_READY, PROGRESS_ROUTE } from '@/lib/progressReady';
import { useFamily } from '@/store/FamilyStore';
import { colors } from '@/theme';
import type { Href } from 'expo-router';

const WGO_TILE: Record<Exclude<WgoItem, 'shifts' | 'patterns'>, { href: string; icon: 'sparkles' | 'radio' | 'trending-up' }> = {
  insights: { href: '/tools/insights', icon: 'sparkles' },
  radar: { href: '/tools/radar', icon: 'radio' },
  progress: { href: PROGRESS_ROUTE, icon: 'trending-up' },
};

/**
 * Daily life: check-ins, wins, meetings, medications, appointments, documents, location check-ins, drug tests and lab
 * kits, the care team, professionals and the directory. What fits the stage comes first; everything else is one tap
 * away (nothing is hidden for good). Money is its own section. What's going on is at the top.
 */
export default function Life() {
  const { t } = useTranslation('hubs');
  const { t: tg } = useTranslation('together');
  const { state, me } = useFamily();
  const stage = chosenStage(state);
  // A family connected to a practice: Our Professionals first (messages, tasks and sessions with their team).
  const connected = (state.care?.links ?? []).some((l) => l.status === 'active');
  const { first, rest } = lifeView(me.role, stage, connected);
  const tile = (k: LifeItem) => <ToolTile key={k} tool={TOOLS.find((x) => x.key === k)!} />;
  const { lovedName } = useTogether();
  // A hub switched off (feature switches): what it held is here instead, so nothing is out of reach.
  const off = switchedOffOnLife(me.role, stage, { whatsGoingOn: useFeature('whats_going_on'), talkTab: useFeature('talk_tab') }, PROGRESS_READY);
  const wgoTile = (k: WgoItem) => {
    const x = WGO_TILE[k as keyof typeof WGO_TILE];
    return x ? <HubTile key={k} href={x.href as Href} icon={x.icon} color={colors.plum} title={t(`wgo.${k}.title`)} blurb={k === 'insights' ? t('wgo.insights.sub', { name: lovedName }) : t(`wgo.${k}.sub`)} /> : null;
  };
  const talkTile = (k: TalkItem) => {
    const tool = TOOLS.find((x) => x.key === (k as string));
    return tool ? <ToolTile key={k} tool={tool} /> : <HubTile key={k} href={TALK_ROUTES[k] as Href} icon="chatbubbles" color={colors.bridge} title={t(`talk.items.${k}.title`)} blurb={t(`talk.items.${k}.blurb`)} />;
  };
  return (
    <Screen>
      <WhatsGoingOnCard />
      <Section title={me.role === 'recovery' ? t('life.mine') : t('life.first')}>
        {me.role !== 'recovery' && stage ? <Small>{t('life.firstSub', { stage: tg(`stage.${stage}.name`) })}</Small> : null}
        {first.map(tile)}
      </Section>
      <MoneyCard />
      {rest.length ? <Fold title={t('life.rest', { count: rest.length })}>{rest.map(tile)}</Fold> : null}
      {off.wgo.length ? (
        <Fold title={t('wgo.title')}>
          <FamilyGlance />
          {off.wgo.map(wgoTile)}
        </Fold>
      ) : null}
      {off.talk.length ? <Fold title={t('tabs.talk')}>{off.talk.map(talkTile)}</Fold> : null}
    </Screen>
  );
}
