import { BoundaryReflection } from '@/components/BoundaryReflection';
import { useState } from 'react';
import { router, type Href } from 'expo-router';
import { ConfirmButton } from '@/components/ConfirmButton';
import { Body, Button, Card, Chips, Field, H2, Label, Row, Small } from '@/components/ui';
import { colors, space } from '@/theme';
import { pages, future, validDay, type Panel, type Entry, type L, type Command, type Person } from './model';
import { orientation, stages, readiness, repairs, supportQuestions, comparison } from './guides';
import { Records } from './Records';

const gap = { gap: space(2) };
type Props = Panel & { page: string };
const byName = (a: Person[]) => Object.fromEntries(a.map((v) => [v.id, v.name]));
function Pick({ list, value, pick }: { list: Person[]; value: string; pick: (id: string) => void }) {
  return <Chips options={list.map((v) => v.id)} value={value} labels={byName(list)} onChange={pick} />;
}
export function Tools(p: Props) {
  const { l, data: d, page, practice, select, send, busy } = p;
  const cards = d.cards.filter((c) => c.kind === page);
  const groups: Record<string, string[]> = {
    question: ['hours', 'faq'],
    lesson: ['join'],
    consent: ['labs'],
    coverage: ['hours'],
    outreach: ['invite'],
    road: ['suggest'],
    win: ['celebrate'],
  };
  const related = d.cards.filter((c) => groups[page]?.includes(c.kind));
  const [rev, set] = useState(0);
  const save = async (c: Command) => {
    const ok = await send(c);
    if (ok) set((v) => v + 1);
    return ok;
  };
  const premium = !practice && ['trial', 'scenario', 'repair'].includes(page) && !d.plus;
  const needOrg = practice && ['lesson', 'interval'].includes(page) && !d.academy;
  const setup = ['consent', 'lesson', 'outreach'].includes(page) && !practice;
  const readonly = practice && ['question', 'packet', 'consent', 'readiness', 'date', 'trial'].includes(page);
  return (
    <>
      {page === 'question' && (
        <Small>
          {l(
            'For non-urgent questions. Avoid patient details. The team may need permission to discuss care.',
            'Para dudas no urgentes. Omite datos del paciente. Puede requerirse autorización para hablar del tratamiento.',
          )}
        </Small>
      )}
      {related.length > 0 && <Records {...p} items={related} />}
      {setup && <Permissions {...p} />}
      {premium ? (
        <Card>
          <Body>
            {l(
              'Family Plus unlocks this exercise. You can still review your earlier work.',
              'Family Plus desbloquea este ejercicio. Puedes consultar tu trabajo anterior.',
            )}
          </Body>
          <Button title="Family Plus" onPress={() => router.push('/tools/subscription' as Href)} />
        </Card>
      ) : needOrg ? (
        <Small>{l('Requires an active Organization plan.', 'Requiere el plan Organización activo.')}</Small>
      ) : readonly || setup ? null : practice && page === 'coverage' && !d.owner ? (
        <Small>{l('Only the owner assigns backups.', 'Solo el propietario asigna suplentes.')}</Small>
      ) : (
        <Composer {...p} page={practice && page === 'outreach' ? 'invite' : page} key={rev} send={save} />
      )}
      {page === 'packet' && !practice && !p.presenting && (
        <Button
          kind="secondary"
          title={l('Manage connections and referrals', 'Gestionar conexiones y referencias')}
          onPress={() => router.push('/tools/professionals')}
        />
      )}
      {page === 'lesson' && !practice && !p.presenting && (
        <Button
          kind="secondary"
          title={l('Open Family Academy', 'Abrir Academia Familiar')}
          onPress={() => router.push('/tools/partner-programs')}
        />
      )}
      {page === 'readiness' && !practice && !p.presenting && (
        <Button
          kind="secondary"
          title={l('Review discharge milestones', 'Revisar pasos del alta')}
          onPress={() => router.push('/tools/partner-programs')}
        />
      )}
      {page === 'consent' && practice && (
        <Button title={l('Review notifications', 'Revisar avisos')} onPress={() => select('alerts')} />
      )}
      {cards.length > 0 ? (
        <Records {...p} items={cards} />
      ) : (
        <Small>{l('Nothing here yet.', 'Aún no hay nada aquí.')}</Small>
      )}
    </>
  );
}

function Permissions({ l, page, data: d, busy, send }: Props) {
  const list = d.links.filter((a) => (page === 'outreach' ? !a.live : a.live && (page !== 'lesson' || a.academy)));
  const kinds =
    page === 'lesson' ? ['join'] : page === 'outreach' ? ['outreach'] : ['consent', ...(d.labs ? ['labs'] : [])];
  const text: Record<string, string> = {
    join: l(
      'Receive scheduled education from this program. You can leave at any time.',
      'Recibe educación programada. Puedes salir cuando quieras.',
    ),
    outreach: l(
      'Allow this organization to check in after a period without program activity. No renewed access to your records.',
      'Permite el contacto tras un periodo sin actividad. No recuperan acceso a tus registros.',
    ),
    consent: l(
      'Allow automated analysis of my future break requests in Family programs. After repeated unanswered requests, share counts and dates with this team and prompt me to check in. Excludes notes and private scores. This cannot monitor emergencies.',
      'Permito analizar futuras solicitudes de relevo en Programas familiares. Si quedan varias sin respuesta, compartir fechas y cantidades con el equipo y sugerirme seguimiento. Excluye notas y puntuaciones privadas. No supervisa emergencias.',
    ),
    labs: l(
      'Allow alerts about my verified results to this team while it already has access to my tests.',
      'Permitir avisos de mis resultados verificados mientras este equipo tenga acceso a mis pruebas.',
    ),
  };
  return (
    <>
      {!list.length && (
        <Small>{l('There is no eligible connected program.', 'No hay programa conectado disponible.')}</Small>
      )}
      {list.map((a) =>
        kinds.map((kind) => {
          const row = d.cards.find((c) => c.kind === kind && c.org === a.id && c.mine);
          return (
            <Card key={a.id + kind} style={gap}>
              <Label>{a.name}</Label>
              <Body>{text[kind]}</Body>
              <ConfirmButton
                disabled={busy}
                kind="secondary"
                title={row ? l('Withdraw', 'Retirar') : l('Opt in', 'Activar')}
                message={row ? l('End this permission?', '¿Retirar este permiso?') : text[kind]}
                onConfirm={() =>
                  send(row ? { op: 'remove', id: row.id } : { op: 'create', org: a.id, kind, title: pages(l)[kind] })
                }
              />
            </Card>
          );
        }),
      )}
    </>
  );
}

function Composer({ l, data: d, page: k, practice, send, busy, select, family, presenting }: Props) {
  const label = pages(l);
  const [title, setTitle] = useState(''),
    [body, setBody] = useState(''),
    [step, index] = useState(0);
  const [answers, update] = useState<Record<number, string>>({});
  const [subject, choose] = useState(''),
    [org, connect] = useState(''),
    [share, scope] = useState('private');
  const [due, date] = useState(future(k === 'trial' ? 30 : 7)),
    [days, count] = useState(k === 'interval' ? '30' : '0');
  const [preview, review] = useState(false);
  const isRoad = k === 'road' || k === 'suggest',
    isQuiz = k === 'readiness',
    isRepair = k === 'repair';
  const scheduled = ['trial', 'coverage', 'date'].includes(k);
  const structured = ['readiness', 'support', 'scenario', 'packet'].includes(k);
  const needsOrg = !practice && ['packet', 'question'].includes(k);
  const canOrg = !practice && ['scenario', 'date', 'coordination', 'readiness'].includes(k);
  const canShare = !practice && ['date', 'support'].includes(k);
  const links = d.links.filter((a) => a.live && (k !== 'readiness' || a.primary));
  const chosen = links.find((a) => a.id === org);
  const stage = stages(l),
    repair = repairs(l);
  const topics = [
    l('General', 'General'),
    l('Admissions', 'Admisiones'),
    l('Billing and insurance', 'Pagos y seguro'),
    l('Discharge', 'Alta'),
    l('Education', 'Educación'),
    l('Clinical', 'Clínica'),
  ];
  const quiz = [l('Ready', 'Listo'), l('Need help', 'Necesito ayuda'), l('Unsure', 'No sé')];
  const prompts =
    k === 'support'
      ? supportQuestions(l)
      : isQuiz
        ? readiness(l)
        : k === 'scenario'
          ? [l('Response A', 'Respuesta A'), l('Response B', 'Respuesta B'), l('Response C', 'Respuesta C')]
          : k === 'packet'
            ? [
                l('Boundaries', 'Límites'),
                l('Education completed', 'Educación realizada'),
                l('Goals', 'Metas'),
                l('Open tasks', 'Tareas pendientes'),
                l('Contact preferences', 'Preferencias de contacto'),
                l('Discharge preparation', 'Preparación para el alta'),
                l('Concerns', 'Inquietudes'),
              ]
            : [];
  const shared = practice
    ? ['coverage', 'note'].includes(k)
      ? l('Practice staff only', 'Solo personal')
      : family
        ? l('Family and practice', 'Familia y equipo')
        : l('Program resource', 'Recurso del programa')
    : chosen
      ? chosen.name +
        (['packet', 'question', 'readiness'].includes(k)
          ? l(' · you and their staff only', ' · solo tú y el personal')
          : l(' · plus your family', ' · y tu familia'))
      : k === 'relief'
        ? (d.people.find((a) => a.id === subject)?.name ?? l('Select a helper', 'Elige a alguien'))
        : ['scenario', 'trial', 'win', 'coordination'].includes(k) || share === 'yes'
          ? l('Your family', 'Tu familia')
          : l('Only you', 'Solo tú');
  const fields = prompts.map((q, i) => (answers[i]?.trim() ? q + ' — ' + answers[i].trim() : '')).filter(Boolean);
  const text = structured ? fields.join('\n') : body.trim();
  const heading = isRoad
    ? stage[step][0]
    : isRepair
      ? repair[step][0]
      : k === 'question' || k === 'faq'
        ? topics[step] + ' · ' + title.trim()
        : ['support', 'readiness', 'packet', 'coverage', 'interval', 'hours'].includes(k)
          ? label[k]
          : title.trim();
  const people = k === 'lesson' ? d.lessons : d.people;
  const cmd: Command = {
    op: 'create',
    kind: k,
    title: heading,
    body: text,
    subject: subject || undefined,
    org: chosen?.id,
    share: share === 'yes' ? 'yes' : undefined,
    due: scheduled ? due : undefined,
    step: ['lesson', 'interval'].includes(k) ? Number(days) : isRoad || isRepair ? step : undefined,
  };
  const invalid =
    busy ||
    !heading ||
    heading.length > 180 ||
    text.length > 2400 ||
    (needsOrg && !chosen) ||
    (['question', 'faq'].includes(k) && !title.trim()) ||
    (['relief', 'coverage'].includes(k) && !subject) ||
    (structured && !fields.length) ||
    ((isQuiz || k === 'scenario') && fields.length !== prompts.length) ||
    (['lesson', 'hours', 'faq', 'repair', 'note', 'coordination', 'trial', 'invite'].includes(k) && !text) ||
    (scheduled && (!validDay(due) || due < future(k === 'trial' ? 1 : 0))) ||
    (['interval', 'lesson'].includes(k) &&
      (!/^\d{1,3}$/.test(days) || Number(days) > 730 || (k === 'interval' && Number(days) < 7)));
  const hints: Record<string, string> = {
    road: l(
      'Choose your current stage. You can change it without changing the shared family plan.',
      'Elige tu etapa. Cambiarla no modifica el plan familiar.',
    ),
    scenario: l(
      'Describe a situation and three responses. Each person chooses before comparing. The practice sees responses only for shared scenarios.',
      'Describe una situación y tres respuestas. Cada persona elige antes de comparar. El equipo solo ve respuestas de escenarios compartidos.',
    ),
    trial: l(
      'Set a boundary, who will do what, and when to review. Everyone can weigh in at the end.',
      'Establece un límite, responsabilidades y fecha de revisión. Al final todos pueden opinar.',
    ),
    readiness: l(
      'Answer for yourself. This starts a conversation and does not decide discharge.',
      'Responde por ti. Esto inicia una conversación y no decide el alta.',
    ),
    support: l(
      'Answer only what you want to share. Remove a saved version before changing its audience.',
      'Responde solo lo que quieras compartir. Elimina una versión anterior antes de cambiar el público.',
    ),
    repair: l(
      'A private reflection. Skip any exercise that feels unsafe. Reconnecting is optional.',
      'Reflexión privada. Omite cualquier ejercicio que te parezca inseguro. El contacto es opcional.',
    ),
    coordination: l(
      'Name a responsibility, the person handling it, a time and a backup. Everyone in the selected audience can read this. Omit confidential details.',
      'Indica tarea, responsable, hora y alternativa. Todos los destinatarios pueden leerlo. Omite datos confidenciales.',
    ),
    packet: l(
      'Choose a connected receiving practice. Enter only your own information and agreed family decisions. Leave fields blank to omit them. This does not transfer charts or end existing connections.',
      'Elige un equipo receptor conectado. Incluye solo tu información y acuerdos familiares. Deja campos vacíos para omitirlos. No se transfieren expedientes ni se cierran conexiones.',
    ),
    lesson: l(
      'Send education automatically after each member opts in. Customize a template or start a new lesson. Day 0 is enrollment. No patient information.',
      'Entrega educación tras la inscripción de cada persona. Personaliza una plantilla o crea una lección. Día 0 es la inscripción. Sin datos de pacientes.',
    ),
    faq: l(
      'Publish an approved general answer for all connected families. Omit personal information.',
      'Publica una respuesta general aprobada para las familias conectadas. Omite datos personales.',
    ),
    coverage: l(
      'Choose a backup for follow-up requests. The assigned lead keeps access.',
      'Elige un suplente para solicitudes. El responsable mantiene acceso.',
    ),
    hours: l(
      'List hours, time zone, expected response times and after-hours alternatives.',
      'Indica horario, zona horaria, tiempo de respuesta y alternativas.',
    ),
    interval: l(
      'Days without participation before a check-in. Applies to new opt-ins. Minimum 7.',
      'Días de inactividad antes del contacto. Para nuevos participantes. Mínimo 7.',
    ),
    date: l(
      'Prepare for a holiday, court appearance, anniversary or transition. Reminder three days before.',
      'Prepara una fiesta, cita judicial, aniversario o transición. Aviso tres días antes.',
    ),
    relief: l(
      'Choose one helper. Only that person will receive your request.',
      'Elige a una persona. Solo ella recibirá tu petición.',
    ),
  };
  if (preview)
    return (
      <Card style={gap} tint={colors.bridgeSoft}>
        <H2>{heading}</H2>
        <Body>{text}</Body>
        <Label>{shared}</Label>
        <Button title={l('Approve and share', 'Aprobar y compartir')} disabled={invalid} onPress={() => send(cmd)} />
        <Button kind="ghost" title={l('Edit', 'Editar')} onPress={() => review(false)} />
      </Card>
    );
  return (
    <Card style={gap} tint={colors.bridgeSoft}>
      {k === 'trial' && <BoundaryReflection />}
      {hints[k] && <Body>{hints[k]}</Body>}
      {isRoad || isRepair ? (
        <>
          <Chips
            options={(isRepair ? repair : stage).map((v) => v[0])}
            value={(isRepair ? repair : stage)[step][0]}
            onChange={(val) => index((isRepair ? repair : stage).findIndex((v) => v[0] === val))}
          />
          <H2>{(isRepair ? repair : stage)[step][1]}</H2>
          {isRoad && !practice && (!presenting || !stage[step][2].startsWith('/')) && (
            <Button
              small
              kind="secondary"
              title={l('Open related tool', 'Abrir herramienta')}
              onPress={() => {
                const route = stage[step][2];
                if (route.startsWith('/')) router.push(route as Href);
                else select(route);
              }}
            />
          )}
        </>
      ) : null}
      {k === 'lesson' && (
        <Chips
          options={orientation(l).map((a) => a[1])}
          value={title}
          onChange={(v) => {
            const [n, t, b] = orientation(l).find((a) => a[1] === v)!;
            count(String(n));
            setTitle(t);
            setBody(b);
          }}
        />
      )}
      {['faq', 'question'].includes(k) && (
        <Chips options={topics} value={topics[step]} onChange={(v) => index(topics.indexOf(v))} />
      )}
      {['lesson', 'interval'].includes(k) && (
        <Field label={l('Days', 'Días')} value={days} keyboardType="numeric" onChangeText={count} maxLength={3} />
      )}
      {!isRoad && !isRepair && !['readiness', 'support', 'packet', 'coverage', 'interval', 'hours'].includes(k) && (
        <Field
          label={['scenario', 'faq', 'question'].includes(k) ? l('Question', 'Pregunta') : l('Title', 'Título')}
          maxLength={145}
          value={title}
          onChangeText={setTitle}
        />
      )}
      {prompts.map((q, i) =>
        isQuiz ? (
          <Card key={i}>
            <Body>{q}</Body>
            <Chips options={quiz} value={answers[i] ?? null} onChange={(v) => update({ ...answers, [i]: v })} />
          </Card>
        ) : (
          <Field
            key={i}
            label={q}
            value={answers[i] ?? ''}
            onChangeText={(v) => update({ ...answers, [i]: v })}
            maxLength={250}
          />
        ),
      )}
      {!structured && k !== 'interval' && (
        <Field
          label={
            isRoad
              ? l('My next step', 'Mi próximo paso')
              : k === 'faq'
                ? l('Approved answer', 'Respuesta aprobada')
                : l('Details', 'Detalles')
          }
          value={body}
          multiline
          maxLength={2200}
          onChangeText={setBody}
        />
      )}
      {scheduled && (
        <Field label={l('Date (YYYY-MM-DD)', 'Fecha (AAAA-MM-DD)')} value={due} onChangeText={date} maxLength={10} />
      )}
      {['coverage', 'relief', 'lesson'].includes(k) && (
        <>
          <Label>
            {k === 'lesson'
              ? l('Optional Academy lesson', 'Lección opcional de Academia')
              : l('Choose a person', 'Elige a alguien')}
          </Label>
          {people.length ? (
            <Pick
              list={k === 'lesson' ? [{ id: '', name: l('None', 'Ninguna') }, ...people] : people}
              value={subject}
              pick={choose}
            />
          ) : (
            <Small>{l('No options available', 'No hay opciones')}</Small>
          )}
        </>
      )}
      {canShare && (
        <Chips
          options={['private', 'yes']}
          labels={{ private: l('Just me', 'Solo yo'), yes: l('Share with family', 'Compartir con la familia') }}
          value={share}
          onChange={scope}
        />
      )}
      {(needsOrg || canOrg) && (
        <>
          <Label>{l('Connected practice', 'Equipo conectado')}</Label>
          {!links.length ? (
            <Small>{l('No eligible practice connected', 'Sin equipo disponible')}</Small>
          ) : (
            <Pick
              list={needsOrg ? links : [{ id: '', name: l('None', 'Ninguno') }, ...links]}
              value={org}
              pick={connect}
            />
          )}
        </>
      )}
      <Label>
        {l('Visible to', 'Visible para')} · {shared}
      </Label>
      <Button
        disabled={invalid}
        title={k === 'packet' ? l('Preview handoff', 'Revisar resumen') : l('Save', 'Guardar')}
        onPress={() => (k === 'packet' ? review(true) : send(cmd))}
      />
    </Card>
  );
}
