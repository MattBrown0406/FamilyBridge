import { Stack, router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Activity, Composer } from '@/components/partners/Activities';
import { Benchmarks } from '@/components/partners/Benchmarks';
import { Booking } from '@/components/partners/Booking';
import { ProgramGuide } from '@/components/partners/ProgramGuide';
import { EnrollmentPanel } from '@/components/partners/Programs';
import { usePartner } from '@/components/partners/usePartner';
import { Body, Button, Card, Chips, Field, H2, Screen, Small } from '@/components/ui';
import { useFeature } from '@/lib/featureSwitches';
import type { Snapshot } from '@/lib/partnerPrograms';
import { useFamily } from '@/store/FamilyStore';
import { usePro } from '@/store/ProStore';
import { colors, space } from '@/theme';

export default function PracticePrograms() {
  const { t } = useTranslation('partners');
  const { pro, me } = usePro();
  const { mode } = useFamily();
  const enabled = useFeature('organization_programs');
  const { link } = useLocalSearchParams<{ link?: string }>();
  const demo = mode === 'proDemo';
  const allowed = pro && me && !pro.org.isCrisisLine && (demo || (mode === 'pro' && enabled));
  const sample: Snapshot | undefined =
    allowed && demo
      ? {
          name: pro.org.brandName ?? pro.org.name,
          live: !!link,
          paid: true,
          academy: true,
          manager: false,
          eligible: false,
          enrollment: {},
          hosts: pro.staff
            .filter((s) => s.status === 'active')
            .map((s) => ({ id: s.id, name: s.name, mine: s.id === me.id, enabled: false })),
          owner: me.role === 'owner',
          slots: [],
          items: [],
          roster: pro.cases
            .filter((c) => c.link.kind !== 'crisis')
            .map((c) => ({ id: c.link.id, name: c.family.familyName, site: '', live: true })),
        }
      : undefined;
  return (
    <Screen>
      <Stack.Screen options={{ title: t('manage') }} />
      {allowed ? (
        <Manage key={[mode, me.id, pro.org.id, link].join('/')} org={pro.org.id} link={link ?? null} sample={sample} />
      ) : (
        <Small>{t('unavailable')}</Small>
      )}
    </Screen>
  );
}

function Manage({ org, link, sample }: { org: string; link: string | null; sample?: Snapshot }) {
  const { t } = useTranslation('partners');
  const outcomes = useFeature('practice_outcomes');
  const api = usePartner(org, link, null, sample);
  const { data, send, busy } = api;
  const [tab, select] = useState('families');
  const [search, filter] = useState('');
  const tabs = link
    ? ['families', 'academy', 'events']
    : ['families', 'academy', 'events', 'booking', ...(outcomes ? ['outcomes'] : [])];
  const panel = data && { ...api, data };
  const contact = data?.roster.find((c) => c.id === link);
  const live = !link || data?.live || data?.enrollment.alumni;
  return (
    <>
      {api.error ? <Small style={{ color: colors.coralDeep }}>{t('failed')}</Small> : null}
      <Button
        small
        kind="ghost"
        icon="refresh"
        title={t('refresh')}
        disabled={busy}
        onPress={() => send({ op: 'read' })}
      />
      {sample ? <Small>{t('demo')}</Small> : null}
      {panel && data ? (
        <>
          <Card style={{ gap: space(2) }} tint={colors.bridgeSoft}>
            <H2>{contact?.name ?? data.name}</H2>
            <Body>{link ? t('one') : t('overview')}</Body>
            {link ? (
              <Button small kind="secondary" title={t('back')} onPress={() => router.replace('/pro/programs')} />
            ) : null}
          </Card>
          <Chips
            options={tabs}
            labels={Object.fromEntries(tabs.map((k) => [k, t(k)]))}
            value={tab}
            disabled={busy}
            onChange={select}
          />
          {tab === 'families' && !link ? (
            <>
              {!sample && data.owner ? <ProgramGuide org={org} link={null} staff /> : null}
              <Field label={t('find')} value={search} onChangeText={filter} />
              {!data.roster.length ? <Small>{t('empty')}</Small> : null}
              {data.roster
                .filter((r) => (r.name + ' ' + r.site).toLowerCase().includes(search.trim().toLowerCase()))
                .map((r) => (
                  <Card key={r.id} style={{ gap: space(2) }} tint={r.follow ? colors.sunriseSoft : undefined}>
                    <H2>{r.name}</H2>
                    <Small>
                      {[
                        r.site,
                        t(r.live ? 'current' : r.alumni ? 'alumni' : 'former'),
                        r.primary ? t('primary') : '',
                        r.follow ? t('requested') : '',
                      ]
                        .filter(Boolean)
                        .join(' · ')}
                    </Small>
                    <Button
                      small
                      kind="secondary"
                      title={t('manageFamily')}
                      onPress={() => router.push({ pathname: '/pro/programs', params: { link: r.id } })}
                    />
                  </Card>
                ))}
            </>
          ) : null}
          {tab === 'families' && link ? <EnrollmentPanel panel={panel} staff /> : null}
          {tab === 'academy' || tab === 'events' ? (
            <>
              {tab === 'academy' && !data.academy ? (
                <Card>
                  <Body>{t('tier')}</Body>
                  {data.owner ? <Button title={t('plans')} onPress={() => router.push('/pro/billing')} /> : null}
                </Card>
              ) : live ? (
                <Composer key={tab} panel={panel} targeted={!!link} lesson={tab === 'academy'} />
              ) : null}
              {data.items
                .filter((i) => (i.kind === 'lesson') === (tab === 'academy'))
                .map((item) => (
                  <Activity key={item.id} item={item} staff panel={panel} />
                ))}
            </>
          ) : null}
          {tab === 'booking' ? (
            data.academy || data.slots.length ? (
              <Booking panel={panel} staff />
            ) : (
              <Body>{t('tier')}</Body>
            )
          ) : null}
          {tab === 'outcomes' && outcomes ? <Benchmarks panel={panel} /> : null}
        </>
      ) : !api.error ? (
        <Small>{t('loading')}</Small>
      ) : null}
    </>
  );
}
