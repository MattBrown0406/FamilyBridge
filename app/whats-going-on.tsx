import { Stack, type Href } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { HubCard } from '@/components/hubs/HubParts';
import { FamilyPatternsCard } from '@/components/insights/FamilyPatternsCard';
import { ShiftsCard } from '@/components/shifts/ShiftsCard';
import { useTogether } from '@/components/together/useTogether';
import { Intro, Screen, Section } from '@/components/ui';
import { recentSigns, whatsGoingOn, type WgoItem } from '@/lib/hubs';
import { PROGRESS_READY, PROGRESS_ROUTE } from '@/lib/progressReady';
import { useFamily } from '@/store/FamilyStore';
import { colors } from '@/theme';

/**
 * What's going on: what changed lately, Family Insights, patterns across the family, the early-warning radar, and the
 * family's progress (outcomes). Reached from Life and from Today. Each part keeps its own rules: insights, shifts and
 * patterns are the family helpers'; the radar shows the person in recovery their own part unless it was shared.
 */
export default function WhatsGoingOn() {
  const { t } = useTranslation('hubs');
  const { state, me } = useFamily();
  const { lovedName } = useTogether();
  const items = whatsGoingOn(me.role, PROGRESS_READY);
  const latest = state.insightsEnabled ? state.insights?.[0]?.data?.headline : undefined;
  const signs = recentSigns(state.observations, me.role, me.id, state.radarShared);

  const part = (k: WgoItem) => {
    switch (k) {
      case 'shifts':
        return <ShiftsCard key={k} />;
      case 'patterns':
        return <FamilyPatternsCard key={k} />;
      case 'insights':
        return (
          <Section key={k} title={t('wgo.insights.section')}>
            <HubCard href="/tools/insights" icon="sparkles" color={colors.plum} title={t('wgo.insights.title')} sub={latest ? t('wgo.insights.latest', { headline: latest }) : t('wgo.insights.sub', { name: lovedName })} />
          </Section>
        );
      case 'radar':
        return (
          <Section key={k} title={t('wgo.radar.section')}>
            <HubCard href="/tools/radar" icon="radio" color={colors.plum} title={t('wgo.radar.title')} sub={signs ? t('wgo.radar.recent', { count: signs }) : t('wgo.radar.sub')} />
          </Section>
        );
      case 'progress':
        return (
          <Section key={k} title={t('wgo.progress.section')}>
            <HubCard href={PROGRESS_ROUTE as Href} icon="trending-up" color={colors.sage} title={t('wgo.progress.title')} sub={t('wgo.progress.sub')} />
          </Section>
        );
    }
  };

  return (
    <Screen>
      <Stack.Screen options={{ title: t('wgo.title') }} />
      <Intro icon="pulse" color={colors.plum}>{me.role === 'recovery' || me.role === 'professional' ? t('wgo.introOwn') : t('wgo.intro', { name: lovedName })}</Intro>
      {items.map(part)}
    </Screen>
  );
}
