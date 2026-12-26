import { useState } from 'react';
import { router } from 'expo-router';
import { ConfirmButton } from '@/components/ConfirmButton';
import { Body, Button, Card, Chips, Field, H2, Label, Row, Small } from '@/components/ui';
import { colors, space } from '@/theme';
import { comparison } from './guides';
import { pages, future, type Entry, type Panel } from './model';

type Props = Panel & { item: Entry };
export function Records({ items, ...panel }: Panel & { items: Entry[] }) {
  return (
    <>
      {items.map((item) => (
        <RecordView key={item.id} {...panel} item={item} />
      ))}
    </>
  );
}
function RecordView({ item: c, l, data: d, send, busy, practice, select, demo }: Props) {
  const [text, write] = useState('');
  const k = c.kind;
  const org = d.links.find((a) => a.id === c.org);
  const replies = c.replies ?? [];
  const mine = replies.find((a) => a.mine);
  const active = !c.closed;
  const staffQuestion = practice && k === 'question';
  const canReply =
    active &&
    (staffQuestion ||
      ['coordination', 'packet', 'readiness', 'invite', 'celebrate'].includes(k) ||
      (!practice && ['trial', 'repair'].includes(k)));
  const named = (id?: string) => d.people.find((m) => m.id === id)?.name;
  const submit = async (body: string) => {
    if (await send({ op: 'reply', id: c.id, body })) write('');
  };
  const decision = comparison(replies.map((v) => v.message));
  const vis: Record<string, string> = {
    private: l('Only you', 'Solo tú'),
    family: l('Family', 'Familia'),
    practice: l('Sender and practice', 'Remitente y equipo'),
    selected: l('Selected helper', 'Persona elegida'),
    shared: l('Family and practice', 'Familia y equipo'),
    staff: l('Staff only', 'Solo personal'),
    program: l('Program', 'Programa'),
  };
  return (
    <Card style={{ gap: space(2) }} tint={active ? undefined : colors.sageSoft}>
      <Small>
        {[org?.name, c.mine ? l('You', 'Tú') : c.name, vis[c.audience], !active ? l('Closed', 'Cerrado') : null]
          .filter(Boolean)
          .join(' · ')}
      </Small>
      <H2>{c.title}</H2>
      {c.due && <Label>{c.due}</Label>}
      {k === 'lesson' && (
        <Small>
          {l('Days after enrollment', 'Días desde inscripción')} · {c.step}
        </Small>
      )}
      {k === 'interval' && (
        <Small>
          {c.step} {l('days', 'días')}
        </Small>
      )}
      {c.body && <Body>{c.body}</Body>}
      {c.assigned && (
        <Label>
          {l('Assigned', 'Responsable')} · {named(c.assigned) ?? l('Team', 'Equipo')}
        </Label>
      )}
      {k === 'relief' && c.mine && <Small>{named(c.subject)}</Small>}
      {staffQuestion && active && (
        <>
          <Label>{l('Assign or transfer', 'Asignar o transferir')}</Label>
          <Chips
            options={d.people.map((a) => a.id)}
            labels={Object.fromEntries(d.people.map((a) => [a.id, a.name]))}
            disabled={busy}
            value={c.assigned ?? null}
            onChange={(subject) => send({ op: 'assign', id: c.id, subject })}
          />
        </>
      )}
      {k === 'scenario' ? (
        <>
          {!practice && active && (
            <Chips options={['A', 'B', 'C']} value={mine?.message ?? null} disabled={busy} onChange={submit} />
          )}
          {replies.length > 0 && (
            <>
              <Body>{decision.counts.map((n, i) => 'ABC'[i] + ' · ' + n).join('     ')}</Body>
              <Small>
                {decision.agreed
                  ? l(
                      'Your answers agree. Try the response as a family agreement.',
                      'Coinciden. Prueben la respuesta como acuerdo.',
                    )
                  : replies.length < 2
                    ? l('Waiting for a second answer.', 'Esperando otra respuesta.')
                    : l(
                        'Different choices. Talk through what each option protects.',
                        'Opciones diferentes. Hablen de qué protege cada elección.',
                      )}
              </Small>
              {!practice && <Button small title={pages(l).trial} onPress={() => select('trial')} />}
            </>
          )}
        </>
      ) : (
        replies.map((a, i) => (
          <Body key={i}>
            {a.mine ? l('You', 'Tú') : a.name} · {a.message}
          </Body>
        ))
      )}
      {active && k === 'suggest' && !practice && (
        <Button
          small
          title={l('Use this stage', 'Usar esta etapa')}
          disabled={busy}
          onPress={() => send({ op: 'create', kind: 'road', title: c.title, body: c.body, step: c.step })}
        />
      )}
      {active && k === 'relief' && !mine && !c.mine && !replies.length && (
        <Button
          title={l('I can cover this', 'Puedo cubrirlo')}
          disabled={busy}
          onPress={() => submit(l('Covered', 'Cubierto'))}
        />
      )}
      {active && k === 'lesson' && !practice && (
        <>
          {c.subject && !demo && (
            <Button
              small
              title={l('Open linked Academy lesson', 'Abrir lección vinculada')}
              onPress={() =>
                router.push({ pathname: '/tools/partner-programs', params: { academy: c.subject, practice: c.org } })
              }
            />
          )}
          {!mine && (
            <Button
              small
              disabled={busy}
              title={l('Complete lesson', 'Completar lección')}
              onPress={() => submit(l('Completed', 'Completada'))}
            />
          )}
        </>
      )}
      {canReply && (
        <>
          {k === 'trial' && (
            <Body>
              {c.due && c.due <= future(0)
                ? l(
                    'Review due. What worked? What felt difficult? Keep, change or end the agreement?',
                    'Revisión pendiente. ¿Qué funcionó? ¿Qué fue difícil? ¿Continuar, cambiar o terminar?',
                  )
                : l('What is working so far?', '¿Qué está funcionando?')}
            </Body>
          )}
          <Field
            multiline
            label={mine ? l('Replace my response', 'Reemplazar respuesta') : l('Respond', 'Responder')}
            value={text}
            maxLength={1000}
            onChangeText={write}
          />
          <Button
            small
            disabled={busy || !text.trim()}
            title={l('Send response', 'Enviar respuesta')}
            onPress={() => submit(text.trim())}
          />
        </>
      )}
      <Row wrap>
        {active &&
          (staffQuestion ||
            (k === 'coordination' && practice) ||
            (c.mine && ['scenario', 'question', 'trial', 'relief', 'coordination', 'packet', 'date'].includes(k))) && (
            <ConfirmButton
              disabled={busy}
              title={l('Close', 'Cerrar')}
              message={l('Close this item and stop its reminders?', '¿Cerrar y detener los avisos?')}
              onConfirm={() => send({ op: 'close', id: c.id })}
            />
          )}
        {(c.mine || (practice && d.owner && c.audience === 'program')) && (
          <ConfirmButton
            kind="danger"
            disabled={busy}
            title={l('Remove', 'Eliminar')}
            message={l(
              'Remove this item and its responses for everyone who can see it?',
              '¿Eliminar este elemento y sus respuestas para todos los destinatarios?',
            )}
            onConfirm={() => send({ op: 'remove', id: c.id })}
          />
        )}
      </Row>
    </Card>
  );
}
