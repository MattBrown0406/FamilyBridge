import { Stack, router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Activity } from '@/components/partners/Activities';
import { Booking } from '@/components/partners/Booking';
import { EnrollmentPanel, Feedback } from '@/components/partners/Programs';
import { usePartner } from '@/components/partners/usePartner';
import { Button, Card, Chips, H2, Screen, Small } from '@/components/ui';
import { dayKey, addDays } from '@/lib/dates';
import { useFeature } from '@/lib/featureSwitches';
import { primaryEligible, type Snapshot } from '@/lib/partnerPrograms';
import { useFamily } from '@/store/FamilyStore';
import { useCare } from '@/store/useCare';
import { colors, space } from '@/theme';

export default function PartnerPrograms() {
  const { t } = useTranslation('partners');
  const { mode, me } = useFamily();
  const { care, canDecide } = useCare();
  const enabled = useFeature('organization_programs');
  const params = useLocalSearchParams<{practice?:string}>();
  const [choice, choose] = useState<string>();
  const demo = mode === 'demo';
  const links = care.links
    .filter((l) => l.kind !== 'crisis' && (l.status === 'active' || l.endedBy === 'practice'))
    .sort((a, b) => Number(b.status === 'active') - Number(a.status === 'active'));
  const link = links.find((l) => choice ? l.id === choice : l.orgId === params.practice) ?? links[0];
  const org = care.orgs.find((o) => o.id === link?.orgId);
  const allowed = link && (demo || (mode === 'synced' && enabled));
  const live = link?.status === 'active';
  const sample: Snapshot | undefined =
    demo && org
      ? {
          name: org.brandName ?? org.name,
          live,
          eligible: primaryEligible(org.kind),
          manager: canDecide,
          paid: true,
          academy: true,
          roster: [],
          owner: false,
          hosts: [],
          enrollment: live
            ? { offered: true }
            : { offered: true, accepted: true, alumni: true, discharge: dayKey(addDays(new Date(), -62)) },
          slots: live
            ? []
            : [
                {
                  id: 'sample',
                  url: 'https://meet.google.com/example-demo',
                  at: addDays(new Date(), 2).toISOString(),
                  host: 'Lee',
                  booked: false,
                },
              ],
          items: [
            {
              id: 'sample-lesson',
              kind: 'lesson',
              title: t('demoTitle'),
              body: t('demoBody'),
              exercise: t('demoExercise'),
              audience: 'both',
              poll: t('demoPoll'),
            },
          ],
        }
      : undefined;
  return (
    <Screen>
      <Stack.Screen options={{ title: t('title') }} />
      {allowed ? (
        <>
          {links.length > 1 ? (
            <Chips
              options={links.map((l) => l.id)}
              value={link.id}
              onChange={choose}
              labels={Object.fromEntries(
                links.map((l) => [l.id, care.orgs.find((o) => o.id === l.orgId)?.name ?? t('former')]),
              )}
            />
          ) : null}
          <Partner
            key={[mode, link.id, me.id].join('/')}
            member={me.id}
            org={link.orgId}
            link={link.id}
            sample={sample}
          />
        </>
      ) : (
        <Small>{t('unavailable')}</Small>
      )}
    </Screen>
  );
}

function Partner({ member, org, link, sample }: { member: string; org: string; link: string; sample?: Snapshot }) {
  const { t } = useTranslation('partners');
  const {academy}=useLocalSearchParams<{academy?:string}>();
  const [tab, select] = useState(academy?'academy':'connections');
  const api = usePartner(org, link, member, sample);
  const { data, busy, send } = api;
  const panel = data && { ...api, data };
  const tabs = [
    'connections',
    ...(data?.academy ? ['academy'] : []),
    'events',
    ...(data?.enrollment.alumni ? ['booking'] : []),
    'feedback',
  ];
  const active = tabs.includes(tab) ? tab : 'connections';
  const items = data?.items.filter((x) => (x.kind === 'lesson') === (active === 'academy')) ?? [];
  return (
    <>
      {sample ? <Small>{t('demo')}</Small> : null}
      {api.error ? <Small style={{ color: colors.coralDeep }}>{t('failed')}</Small> : null}
      <Button
        small
        kind="ghost"
        icon="refresh"
        title={t('refresh')}
        disabled={busy}
        onPress={() => send({ op: 'read' })}
      />
      {data && panel ? (
        <>
          <Card tint={colors.bridgeSoft} style={{ gap: space(1) }}>
            <H2>{data.name}</H2>
            <Small>{t(data.live ? 'current' : data.enrollment.alumni ? 'alumni' : 'former')}</Small>
          </Card>
          <Chips
            options={tabs}
            value={active}
            labels={Object.fromEntries(tabs.map((k) => [k, t(k)]))}
            disabled={busy}
            onChange={select}
          />
          {active === 'connections' ? (
            <>
              <Small>{t('familyIntro')}</Small>
              <EnrollmentPanel panel={panel} staff={false} />
            </>
          ) : null}
          {active === 'academy' || active === 'events' ? (
            <>
              {!items.length ? <Small>{t('noItems')}</Small> : null}
              {items.sort((a,b)=>Number(b.id===academy)-Number(a.id===academy)).map((item) => (
                <Activity key={item.id} item={item} panel={panel} staff={false} />
              ))}
            </>
          ) : null}
          {!data.live && !data.enrollment.alumni && !data.enrollment.offered ? (
            <Button kind="secondary" title={t('continue')} onPress={() => router.push('/tools/subscription')} />
          ) : null}
          {active === 'booking' ? <Booking staff={false} panel={panel} /> : null}
          {active === 'feedback' ? data.manager ? <Feedback panel={panel} /> : <Small>{t('manager')}</Small> : null}
        </>
      ) : data === null ? (
        <>
          <Small>{t('unavailable')}</Small>
          <Button kind="secondary" title={t('continue')} onPress={() => router.push('/tools/subscription')} />
        </>
      ) : !api.error ? (
        <Small>{t('loading')}</Small>
      ) : null}
    </>
  );
}
