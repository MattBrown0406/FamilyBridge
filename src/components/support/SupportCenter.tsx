import { Stack, router, useLocalSearchParams, useFocusEffect } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { useTranslation } from 'react-i18next';
import { useFeature } from '@/lib/featureSwitches';
import { supabase } from '@/lib/supabase';
import { useFamily } from '@/store/FamilyStore';
import { usePro } from '@/store/ProStore';
import { Body, Button, Card, H2, Row, Screen, Small } from '@/components/ui';
import { colors, space } from '@/theme';
import { Alerts, Preferences } from './Notifications';
import { pages, preview, type Command, type L, type Snapshot, type Panel } from './model';
import { Tools } from './Tools';

export function SupportCenter({ practice }: { practice: boolean }) {
  const { state, me, mode } = useFamily();
  const { pro, me: staff } = usePro();
  const { i18n } = useTranslation();
  const l: L = (a, b) => (i18n.language.startsWith('es') ? b : a);
  const { family: requested } = useLocalSearchParams<{ family?: string }>();
  const family = practice ? requested : state.familyId;
  const org = practice ? pro?.org.id : undefined;
  const installed = useFeature('support_center');
  const demo = mode === (practice ? 'proDemo' : 'demo');
  const allowed = practice
    ? pro && staff && !pro.org.isCrisisLine && (demo || (mode === 'pro' && installed))
    : me && !me.left && (demo || (mode === 'synced' && family && installed));
  const sample: Snapshot | undefined = demo && allowed
    ? {
        self: practice ? staff!.id : me.id,
        owner: true,
        academy: true,
        labs: false,
        live: true,
        plus: true,
        alerts: [],
        cards: [],
        lessons: [],
        people: practice
          ? (pro?.staff.filter((s) => s.status === 'active') ?? [])
          : state.members.filter((v) => v.id !== me.id && !v.left && v.role !== 'recovery'),
        links: practice
          ? (pro?.cases
              .filter((c) => c.link.kind !== 'crisis')
              .map((c) => ({
                id: c.link.orgId,
                name: pro.org.name,
                family: c.link.familyId,
                familyName: c.family.familyName,
                live: true,
                academy: true,
              })) ?? [])
          : [
              {
                id: 'demo',
                name: 'Summit Treatment Center',
                family: 'sample',
                familyName: state.familyName,
                live: true,
                academy: true,
                primary: true,
              },
            ],
      }
    : undefined;
  return (
    <>
      <Stack.Screen options={{ title: pages(l).home }} />
      {allowed ? (
        <Workspace
          key={[mode, org, family, practice ? staff?.id : me.id].join('/')}
          {...{ org, family, l, sample, practice }}
        />
      ) : (
        <Screen>
          <Small>{l('This account does not have access.', 'Esta cuenta no tiene acceso.')}</Small>
        </Screen>
      )}
    </>
  );
}

function Workspace({
  org,
  family,
  l,
  sample,
  practice,
}: {
  org?: string;
  family?: string;
  l: L;
  sample?: Snapshot;
  practice: boolean;
}) {
  const labEnabled = useFeature('provider_lab_alerts');
  const [data, set] = useState(sample);
  const [page, select] = useState('home');
  const [busy, wait] = useState(false),
    [error, fail] = useState(false);
  const running = useRef(false),
    generation = useRef(0);
  const demo = !!sample;
  const send = useCallback(
    async (cmd: Command) => {
      if (running.current) return false;
      if (demo) {
        set((d) => (d ? preview(d, cmd) : d));
        return true;
      }
      const gen = generation.current;
      running.current = true;
      wait(true);
      fail(false);
      try {
        if (!supabase) throw Error();
        const action =
          cmd.op === 'prefs' ? { ...cmd, tz: Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC' } : cmd;
        const res = await supabase.rpc('support_center', {
          p_family: family ?? null,
          p_org: org ?? null,
          p_action: action,
        });
        if (gen !== generation.current) return false;
        if (res.error || !res.data) throw Error();
        const d = res.data;
        set({
          ...d,
          labs: labEnabled && d.labs === true,
          links: d.links ?? [],
          people: d.people ?? [],
          lessons: d.lessons ?? [],
          cards: d.cards ?? [],
          alerts: d.alerts ?? [],
          prefs: d.prefs?.enabled ? d.prefs : undefined,
        });
        return true;
      } catch {
        if (gen === generation.current) {
          set(undefined);
          fail(true);
        }
        return false;
      } finally {
        if (gen === generation.current) {
          running.current = false;
          wait(false);
        }
      }
    },
    [demo, family, org, labEnabled],
  );
  useFocusEffect(
    useCallback(() => {
      if (demo) return;
      const clear = () => {
        generation.current++;
        running.current = false;
        set(undefined);
        wait(false);
      };
      const read = () => void send({ op: 'read' });
      read();
      const sub = AppState.addEventListener('change', (s) => {
        if (s === 'active') read();
        else clear();
      });
      return () => {
        sub.remove();
        clear();
      };
    }, [demo, send]),
  );
  const labels = pages(l);
  const panel = data ? { data, l, practice, busy, send, select, demo, family } : undefined;
  return (
    <Screen key={page}>
      <Row wrap>
        {page !== 'home' && (
          <Button small kind="ghost" icon="arrow-back" title={labels.home} onPress={() => select('home')} />
        )}
        {!demo && (
          <Button
            small
            disabled={busy}
            kind="ghost"
            icon="refresh"
            title={l('Refresh', 'Actualizar')}
            onPress={() => send({ op: 'read' })}
          />
        )}
      </Row>
      {demo && (
        <Small>
          {l(
            'Preview only. Use fictional details. Changes last until you leave.',
            'Solo vista previa. Usa datos ficticios. Los cambios duran hasta salir.',
          )}
        </Small>
      )}
      {error ? (
        <Small style={{ color: colors.coralDeep }}>
          {l(
            'Could not confirm the change. Refresh before retrying and check your access.',
            'No se pudo confirmar. Actualiza antes de reintentar y comprueba tus permisos.',
          )}
        </Small>
      ) : !panel ? (
        <Small>{l('Loading…', 'Cargando…')}</Small>
      ) : (
        <>
          {page !== 'home' && <H2>{labels[page]}</H2>}
          {page === 'home' ? (
            <Home {...panel} />
          ) : page === 'prefs' ? (
            <Preferences {...panel} />
          ) : page === 'alerts' ? (
            <Alerts {...panel} />
          ) : (
            <Tools key={page} {...panel} page={page} />
          )}
        </>
      )}
    </Screen>
  );
}

function Home({ practice, family, data: d, select, l }: Panel) {
  const labels = pages(l);
  const link = d.links.find((a) => a.family === family);
  const global = practice && !family;
  const options = global
    ? ['lesson', 'faq', 'hours', 'interval']
    : practice
      ? d.live
        ? [
            'question',
            'readiness',
            'scenario',
            'coverage',
            'note',
            'coordination',
            'packet',
            'celebrate',
            'suggest',
            'consent',
          ]
        : ['outreach']
      : [
          'road',
          'support',
          'repair',
          'scenario',
          'trial',
          'relief',
          'date',
          'win',
          'lesson',
          'question',
          'readiness',
          'coordination',
          'packet',
          'consent',
          'outreach',
        ];
  return (
    <>
      <Card style={{ gap: space(2) }} tint={colors.bridgeSoft}>
        <H2>
          {practice ? (link?.familyName ?? l('Your practice', 'Tu equipo')) : l('Work together', 'Trabajar en equipo')}
        </H2>
        <Body>
          {global
            ? l(
                'Manage shared resources here. Choose a family for questions, coverage and alerts.',
                'Gestiona recursos. Elige una familia para preguntas, cobertura y avisos.',
              )
            : l(
                'Choose what to work on and who can see it. This service is not monitored for emergencies.',
                'Elige en qué trabajar y quién puede verlo. No hay supervisión para emergencias.',
              )}
        </Body>
        {!global && (
          <Button
            icon="notifications"
            title={labels.alerts + ' · ' + d.alerts.length}
            onPress={() => select('alerts')}
          />
        )}
        <Button icon="options" kind="secondary" title={labels.prefs} onPress={() => select('prefs')} />
      </Card>
      {options.map((k) => (
        <Button key={k} title={labels[k]} kind="secondary" icon="chevron-forward" onPress={() => select(k)} />
      ))}
      {global && (
        <>
          <H2>{l('Families', 'Familias')}</H2>
          {[...d.links]
            .sort((a, b) => (b.pending ?? 0) - (a.pending ?? 0))
            .map((a) => (
              <Button
                key={a.family}
                kind="secondary"
                title={[
                  a.familyName,
                  !a.live ? 'Alumni' : '',
                  a.pending ? String(a.pending) + ' ' + l('updates', 'avisos') : '',
                ]
                  .filter(Boolean)
                  .join(' · ')}
                onPress={() => router.push({ pathname: '/pro/support', params: { family: a.family } })}
              />
            ))}
        </>
      )}
    </>
  );
}
