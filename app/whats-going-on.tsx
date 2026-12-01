import { Stack, type Href } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { HubCard } from '@/components/hubs/HubParts';
import { FamilyPatternsCard } from '@/components/insights/FamilyPatternsCard';
import { ShiftsCard } from '@/components/shifts/ShiftsCard';
import { FamilyGlance } from '@/components/today/FamilyGlance';
import { useTogether } from '@/components/together/useTogether';
import { Intro, Screen, Section } from '@/components/ui';
import { recentSigns, whatsGoingOn, type WgoItem } from '@/lib/hubs';
import { PROGRESS_READY, PROGRESS_ROUTE } from '@/lib/progressReady';
import { useFamily } from '@/store/FamilyStore';
import { colors } from '@/theme';

/**
 * What's going on: the family at a glance (days, latest win, unity score), what changed lately, Family Insights,
 * patterns across the family, the early-warning radar, and the family's progress (outcomes). Reached from Life and from Today. Each part keeps its own rules: insights, shifts and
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
      {/* The family at a glance (moved here from Today in 7.0): the days counter, the latest win, the unity score. */}
      <FamilyGlance />
      {items.map(part)}
    </Screen>
  );
}
