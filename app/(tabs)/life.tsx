import { useTranslation } from 'react-i18next';
import { Fold } from '@/components/hubs/HubParts';
import { MoneyCard } from '@/components/hubs/MoneyCard';
import { WhatsGoingOnCard } from '@/components/hubs/WhatsGoingOnCard';
import { ToolTile } from '@/components/ToolTile';
import { Section, Screen, Small } from '@/components/ui';
import { chosenStage, TOOLS } from '@/data/tools';
import { lifeView, type LifeItem } from '@/lib/hubs';
import { useFamily } from '@/store/FamilyStore';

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
  return (
    <Screen>
      <WhatsGoingOnCard />
      <Section title={me.role === 'recovery' ? t('life.mine') : t('life.first')}>
        {me.role !== 'recovery' && stage ? <Small>{t('life.firstSub', { stage: tg(`stage.${stage}.name`) })}</Small> : null}
        {first.map(tile)}
      </Section>
      <MoneyCard />
      {rest.length ? <Fold title={t('life.rest', { count: rest.length })}>{rest.map(tile)}</Fold> : null}
    </Screen>
  );
}
