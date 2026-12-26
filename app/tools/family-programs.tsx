import { Stack, useLocalSearchParams } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { HubCard } from '@/components/hubs/HubParts';
import { Reset, Transitions } from '@/components/programs/Plans';
import { Caregiver, Simulator } from '@/components/programs/Practice';
import { Impact } from '@/components/programs/Impact';
import { usePrograms } from '@/components/programs/usePrograms';
import { useTogether } from '@/components/together/useTogether';
import { Button, Card, Empty, Intro, Screen, Small } from '@/components/ui';
import { dayKey } from '@/lib/dayKeys';
import { useFeature } from '@/lib/featureSwitches';
import { useNow } from '@/lib/useNow';
import { useFamily } from '@/store/FamilyStore';
import { colors } from '@/theme';

const panels = {
  reset: { icon: 'sunny', color: colors.sunrise, component: Reset },
  simulator: { icon: 'git-branch', color: colors.plum, component: Simulator },
  caregiver: { icon: 'heart', color: colors.coral, component: Caregiver },
  transitions: { icon: 'trail-sign', color: colors.bridge, component: Transitions },
  impact: { icon: 'stats-chart', color: colors.sage, component: Impact },
} as const;
type Panel = keyof typeof panels;

export default function FamilyPrograms() {
  const { t } = useTranslation('journey');
  const { state, me, mode } = useFamily();
  const { helper, demo } = useTogether();
  const enabled = useFeature('family_programs');
  const today = dayKey(new Date(useNow()));
  const { view } = useLocalSearchParams<{ view?: string }>();
  const panel = (Object.keys(panels) as Panel[]).find(k => k === view);
  const allowed = helper && !me.left && me.status !== 'pending' && (demo || (mode === 'synced' && enabled));
  return (
    <Screen>
      <Stack.Screen options={{ title: allowed && panel ? t(panel + '.title') : t('title') }} />
      {!allowed ? <Empty icon="compass" title={t('title')} body={t('off')} /> : panel ?
        <Program key={[mode, state.familyId, me.id, today, panel].join('/')} panel={panel} today={today} /> :
        <>
          <Intro icon="compass">{t('intro')}</Intro>
          {(Object.keys(panels) as Panel[]).map(key => (
            <HubCard key={key} icon={panels[key].icon} color={panels[key].color}
              tint={key === 'reset' ? colors.sunriseSoft : undefined}
              title={t(key + '.title')} sub={t(key + '.sub')}
              href={{ pathname: '/tools/family-programs', params: { view: key } }} />
          ))}
          {demo ? <Small>{t('demo')}</Small> : null}
        </>}
    </Screen>
  );
}

function Program({ panel, today }: { panel: Panel; today: string }) {
  const { t } = useTranslation('journey');
  const shared = panel === 'simulator' || panel === 'caregiver';
  const { data, save, busy, error } = usePrograms(today, shared);
  const Content = panels[panel].component;
  return <>
    {error ? <Card tint={colors.coralSoft}><Small>{t('error')}</Small>
      <Button small title={t('refresh')} disabled={busy} onPress={() => save({ op: 'read' })} />
    </Card> : null}
    {data ? <Content data={data} save={save} busy={busy} today={today} /> :
      !error ? <Small>{t('loading')}</Small> : null}
    {shared && data ? <Button small kind="ghost" icon="refresh" title={t('refresh')} disabled={busy} onPress={() => save({ op: 'read' })} /> : null}
  </>;
}
