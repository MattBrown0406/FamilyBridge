import { useEffect, useState } from 'react';
import { Switch, Platform } from 'react-native';
import { router } from 'expo-router';
import { Body, Button, Card, Chips, Field, H2, Row, Small, TextCol } from '@/components/ui';
import { colors, space } from '@/theme';
import { categoryNames, defaults, toggled, type Panel } from './model';

const gap = { gap: space(2) };
function Option({ title, on, change }: { title: string; on: boolean; change: () => void }) {
  return (
    <Row>
      <TextCol>
        <Body>{title}</Body>
      </TextCol>
      <Switch value={on} accessibilityLabel={title} onValueChange={change} />
    </Row>
  );
}
export function Preferences({ l, data, practice, family, send, busy, demo }: Panel) {
  const [v, set] = useState(data.prefs ?? defaults);
  const [from, start] = useState(String(v.quiet_start ?? 21));
  const [to, end] = useState(String(v.quiet_end ?? 8));
  const [saved, show] = useState(false);
  useEffect(() => {
    const next = data.prefs ?? defaults;
    set(next);
    start(String(next.quiet_start ?? 21));
    end(String(next.quiet_end ?? 8));
  }, [data.prefs]);
  const valid = [from, to].every((t) => /^([01]?\d|2[0-3])$/.test(t));
  const toggle = (id: number) => set({ ...v, enabled: toggled(v.enabled, id) });
  const labels = categoryNames(l);
  return (
    <>
      <Card tint={colors.bridgeSoft} style={gap}>
        <H2>{practice && family ? l('This family', 'Esta familia') : l('My notifications', 'Mis notificaciones')}</H2>
        <Small>
          {l(
            'These controls cover Support center pushes on your devices. Existing messages, SOS, and other reminders keep their settings.',
            'Estos ajustes controlan avisos del centro en tus dispositivos. Mensajes, SOS y otros recordatorios mantienen sus ajustes.',
          )}
        </Small>
        {Platform.OS === 'web' && (
          <Small>
            {l(
              'Push delivery requires a signed-in phone with notifications allowed.',
              'Para recibir avisos inicia sesión en el móvil y permite notificaciones.',
            )}
          </Small>
        )}
        {practice && family && (
          <Button
            small
            kind="secondary"
            disabled={busy}
            title={l('Use practice defaults', 'Usar mis ajustes generales')}
            onPress={async () => {
              if (await send({ op: 'inherit' })) show(true);
            }}
          />
        )}
      </Card>
      <Card style={gap}>
        {labels.map((title, id) =>
          !id || (!practice && id === 2) || (practice && id === 9) ? null : id === 2 && !data.labs ? (
            <Small key={id}>
              {title} · {l('Waiting for lab activation', 'Pendiente de activación')}
            </Small>
          ) : (
            <Option key={id} title={title} on={v.enabled.includes(id)} change={() => toggle(id)} />
          ),
        )}
        {v.enabled.includes(11) && (
          <Option
            title={l('Group progress in a weekly roundup', 'Agrupar avances en un resumen semanal')}
            on={v.weekly}
            change={() => set({ ...v, weekly: !v.weekly })}
          />
        )}
        {v.enabled.includes(1) && (
          <Option
            title={l('Only messages tagged @Provider', 'Solo mensajes con @Provider')}
            on={v.mentions}
            change={() => set({ ...v, mentions: !v.mentions })}
          />
        )}
      </Card>
      <Card style={gap}>
        <H2>{l('Delivery', 'Entrega')}</H2>
        <Chips
          options={['0', '15', '60', '1440']}
          labels={{ '0': l('Immediate', 'Inmediata'), '15': '15 min', '60': '1 h', '1440': l('Daily', 'Diaria') }}
          value={String(v.cadence)}
          onChange={(n) => set({ ...v, cadence: +n })}
        />
        <Small>
          {l(
            'Quiet hours in local time (0–23). Use the same hour twice for no quiet hours. Appointment changes skip batching.',
            'Horas de silencio locales (0–23). Repite la misma hora para desactivar el silencio. Los cambios de cita no se agrupan.',
          )}
        </Small>
        <Row>
          <TextCol>
            <Field label={l('From', 'Desde')} value={from} keyboardType="numeric" maxLength={2} onChangeText={start} />
          </TextCol>
          <TextCol>
            <Field label={l('Until', 'Hasta')} value={to} keyboardType="numeric" maxLength={2} onChangeText={end} />
          </TextCol>
        </Row>
        <Option
          title={l('Allow weekends', 'Permitir fines de semana')}
          on={v.weekends}
          change={() => set({ ...v, weekends: !v.weekends })}
        />
        <Option
          title={l('Mute for 24 hours', 'Silenciar 24 horas')}
          on={!!v.muted_until && Date.parse(v.muted_until) > Date.now()}
          change={() =>
            set({
              ...v,
              muted_until:
                v.muted_until && Date.parse(v.muted_until) > Date.now()
                  ? null
                  : new Date(Date.now() + 86400000).toISOString(),
            })
          }
        />
        <Button
          title={l('Save preferences', 'Guardar preferencias')}
          disabled={!valid || busy}
          onPress={async () => {
            show(false);
            if (await send({ ...v, op: 'prefs', quiet_start: +from, quiet_end: +to })) show(true);
          }}
        />
        {saved && (
          <Small>{demo ? l('Saved for this preview', 'Guardado en esta vista') : l('Saved', 'Guardado')}</Small>
        )}
      </Card>
    </>
  );
}

export function Alerts({ l, data, busy, send, select, practice, family }: Panel) {
  const labels = categoryNames(l);
  function open(cat: number, source: string) {
    if (cat === 1)
      return practice
        ? router.push({ pathname: '/pro/family/[id]', params: { id: family!, tab: 'chat' } })
        : router.push('/chat');
    if (cat === 2 && practice)
      return router.push({ pathname: '/pro/family/[id]', params: { id: family!, tab: 'tests' } });
    if (cat === 12)
      return practice
        ? router.push({ pathname: '/pro/family/[id]', params: { id: family!, tab: 'tasks' } })
        : router.push('/tools/professionals');
    if (cat === 4 && ['break', 'covered'].includes(source))
      return router.push({ pathname: '/tools/family-programs', params: { view: 'caregiver' } });
    if (source === 'session')
      return practice
        ? router.push({ pathname: '/pro/family/[id]', params: { id: family!, tab: 'sessions' } })
        : router.push('/tools/professionals');
    if (source === 'follow' || ([6, 8, 9].includes(cat) && source !== 'lesson') || source === 'discharge')
      return router.push(practice ? '/pro/programs' : cat === 8 ? '/tools/professionals' : '/tools/partner-programs');
    select(
      [
        '',
        '',
        '',
        'consent',
        'relief',
        'readiness',
        '',
        'question',
        '',
        'lesson',
        'outreach',
        practice ? 'celebrate' : 'win',
        '',
        source === 'packet' ? 'packet' : 'coordination',
        source === 'trial' ? 'trial' : 'scenario',
        'date',
      ][cat] || 'home',
    );
  }
  return (
    <>
      <Button
        title={l('Push settings', 'Configuración de avisos')}
        icon="options"
        kind="secondary"
        onPress={() => select('prefs')}
      />
      {!data.alerts.length && (
        <Small>{l('No new updates in the last 14 days.', 'Sin novedades en los últimos 14 días.')}</Small>
      )}
      {data.alerts.map((a) => (
        <Card key={a.id} style={gap}>
          <H2>{labels[a.category]}</H2>
          <Small>{new Date(a.stamp).toLocaleString()}</Small>
          {a.evidence ? (
            <>
              <Body>
                {l(
                  'Of the recent relief requests, these are still open',
                  'De las solicitudes recientes de relevo, siguen abiertas',
                )}{' '}
                · {a.evidence.open}/{a.evidence.total}
              </Body>
              <Small>{a.evidence.days.join(' · ')}</Small>
              <Body>
                {l(
                  'A check-in about coverage may help. Arrangements made elsewhere may be missing. This is an estimate, not a diagnosis.',
                  'Podría ayudar preguntar por el relevo. Puede haber acuerdos fuera de la app. Es una estimación, no un diagnóstico.',
                )}
              </Body>
            </>
          ) : (
            <Button small title={l('Open', 'Abrir')} onPress={() => open(a.category, a.source)} />
          )}
          <Row wrap>
            {(a.evidence ? ['seen', 'dismiss', 'wrong'] : ['seen']).map((response) => (
              <Button
                small
                kind="ghost"
                key={response}
                disabled={busy}
                title={
                  response === 'seen'
                    ? l('Mark reviewed', 'Marcar revisado')
                    : response === 'wrong'
                      ? l('Not helpful', 'No es útil')
                      : l('Dismiss', 'Descartar')
                }
                onPress={() => send({ op: 'feedback', id: a.id, response })}
              />
            ))}
          </Row>
        </Card>
      ))}
    </>
  );
}
