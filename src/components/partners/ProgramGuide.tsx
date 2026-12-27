import { useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AppState, View } from 'react-native';
import { useAiConsent } from '@/components/AiConsent';
import { ConfirmButton } from '@/components/ConfirmButton';
import { DocSource } from '@/components/docs/DocSource';
import { Body, Button, Card, Chips, Field, H2, Label, Small } from '@/components/ui';
import { useFeature } from '@/lib/featureSwitches';
import { supabase } from '@/lib/supabase';
import {
  editAnswer,
  selectedOption,
  forms,
  choices,
  copy,
  complete,
  trends,
  needsChange,
  type Answers,
  type Kind,
  type Metric,
  type Snapshot,
  type Submission,
} from '@/lib/programGuide';
import { space, colors } from '@/theme';

const gap = { gap: space(2) };
type Props = { org: string; link: string | null; staff: boolean; primary?: boolean; alumni?: boolean };
type Page = Props & { kind: Kind; quarter: number; picking: (on: boolean) => void };
type Command = Record<string, unknown>;
function useCopy() {
  const { i18n } = useTranslation();
  const language = i18n.language.startsWith('es') ? 'es' : 'en';
  const l = (en: string, es: string) => (language === 'es' ? es : en);
  return { l, labels: copy(l), language };
}
// Offer help alongside the participant's recent confirmed misses. The same
// server-filtered history remains available from the main guide later.
export function BarrierHelp({ org, link }: { org: string; link: string }) {
  const enabled = useFeature('program_guide');
  const [open, show] = useState(false);
  const { l } = useCopy();
  if (!enabled) return null;
  return (
    <View style={gap}>
      <Button
        small
        kind="secondary"
        title={
          open
            ? l('Close obstacles', 'Cerrar obstáculos')
            : l('Something got in the way? Explore options', '¿Algo te lo impidió? Explora opciones')
        }
        onPress={() => show(!open)}
      />
      {open && <Session org={org} link={link} staff={false} kind="barrier" quarter={1} picking={() => {}} />}
    </View>
  );
}

export function ProgramGuide(props: Props) {
  const { org, link, staff, alumni, primary } = props;
  const enabled = useFeature('program_guide');
  const tracking = useFeature('aftercare_progress');
  const { l, labels } = useCopy();
  const [kind, choose] = useState<Kind>();
  const [quarter, select] = useState('1');
  const picking = useRef(false);
  useFocusEffect(
    useCallback(() => {
      const sub = AppState.addEventListener('change', (state) => {
        if (state !== 'active' && !picking.current) choose(undefined);
      });
      return () => {
        sub.remove();
        choose(undefined);
      };
    }, []),
  );
  if (!enabled) return null;
  const modes: Kind[] = !link ? ['library', 'report'] : ['liaison', 'assessment'];
  if (link) {
    if (!alumni) {
      if (primary) modes.unshift('rehearsal');
      if (tracking && primary) modes.push('barrier');
      modes.push('session');
      if (!staff) modes.push('boundary');
    }
    if (!staff) modes.push('workshop');
  }
  return (
    <Card style={gap}>
      <H2>{l('Family & program guides', 'Guías familiares y de programa')}</H2>
      <Small>
        {staff
          ? l(
              'For verified programs. Only explicitly shared responses appear here.',
              'Para programas verificados. Solo se muestran respuestas compartidas expresamente.',
            )
          : l(
              'Private by default. Unsaved drafts close when you leave. For urgent help contact local emergency services.',
              'Privado por defecto. Los borradores sin guardar se cierran al salir. Ante una emergencia, llama a los servicios locales.',
            )}
      </Small>
      <Chips options={modes} value={kind ?? null} labels={labels} onChange={choose} />
      {kind === 'report' && (
        <>
          <Small>{l('Completed quarters ago (UTC)', 'Trimestres completos anteriores (UTC)')}</Small>
          <Chips options={['1', '2', '3', '4']} value={quarter} onChange={select} />
        </>
      )}
      {kind && modes.includes(kind) && (
        <>
          <Button small kind="ghost" title={l('Close guide', 'Cerrar guía')} onPress={() => choose(undefined)} />
          <Session
            key={[org, link, staff, kind, quarter].join('/')}
            {...props}
            kind={kind}
            quarter={Number(quarter)}
            picking={(on) => {
              picking.current = on;
            }}
          />
        </>
      )}
    </Card>
  );
}

type Write = (cmd: Command) => Promise<void>;
// Keep answers out of persistent query caches, navigation state and offline queues.
// A changed server projection remounts the editor, including any previous AI result.
function Session(props: Page) {
  const { org, link, staff, kind, quarter } = props;
  const { l } = useCopy();
  const [selection, select] = useState('');
  const [state, set] = useState<{ view: Snapshot | null; version: number }>();
  const [busy, wait] = useState(false);
  const [failed, fail] = useState(false);
  const serial = useRef(0);
  const writing = useRef(false);
  const expiry = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const load = useCallback(
    async (cmd: Command = { op: 'read' }) => {
      if (writing.current) return;
      const write = cmd.op !== 'read';
      const token = ++serial.current;
      const start = Date.now();
      if (write) {
        writing.current = true;
        wait(true);
      }
      try {
        const result = await supabase?.rpc('program_guide', {
          p_org: org,
          p_link: link,
          p_action: { ...cmd, staff, kind, quarter },
        });
        if (serial.current !== token) return;
        const remaining = 30000 - (Date.now() - start);
        if (!result || result.error || remaining <= 0) throw Error();
        const view = result.data as Snapshot | null;
        clearTimeout(expiry.current);
        select((previous) => selectedOption(view?.options ?? [], previous));
        fail(false);
        set((prev) =>
          !write && prev && JSON.stringify(view) === JSON.stringify(prev.view)
            ? prev
            : { view, version: (prev?.version ?? 0) + 1 },
        );
        expiry.current = setTimeout(() => {
          set(undefined);
          fail(true);
        }, remaining);
      } catch {
        if (serial.current === token) {
          set(undefined);
          fail(true);
        }
      } finally {
        if (serial.current === token) {
          writing.current = false;
          wait(false);
        }
      }
    },
    [org, link, staff, kind, quarter],
  );
  useEffect(() => {
    void load();
    const timer = setInterval(() => void load(), 20000);
    return () => {
      serial.current++;
      clearTimeout(expiry.current);
      clearInterval(timer);
    };
  }, [load]);
  if (failed)
    return (
      <>
        <Small>
          {l(
            'Could not confirm the latest version. Check your connection or permissions.',
            'No se pudo confirmar la última versión. Revisa tu conexión o permisos.',
          )}
        </Small>
        <Button title={l('Refresh', 'Actualizar')} onPress={() => load()} />
      </>
    );
  if (!state) return <Small>{l('Checking access…', 'Verificando acceso…')}</Small>;
  if (!state.view)
    return (
      <Small>
        {l('Unavailable for this program, date or permission.', 'No disponible para este programa, fecha o permiso.')}
      </Small>
    );
  return (
    <Guide
      key={state.version}
      selection={selection}
      select={select}
      {...props}
      view={state.view}
      write={load}
      busy={busy}
    />
  );
}
type Loaded = Page & { view: Snapshot; write: Write; busy: boolean };
function Guide(props: Loaded & { selection: string; select: (id: string) => void }) {
  const { view, kind, staff, write, busy } = props;
  const { labels, l } = useCopy();
  const scoped = ['session', 'barrier', 'workshop'].includes(kind);
  const ref = scoped
    ? selectedOption(view.options, props.selection)
    : kind === 'rehearsal' || kind === 'assessment'
      ? view.period
      : '';
  if (kind === 'library') return <Library {...props} />;
  if (kind === 'report') return <Report {...props} />;
  const rows = view.items.filter((x) => kind === 'assessment' || x.ref === ref);
  const current = rows.find((x) => x.ref === ref);
  if (scoped && !ref)
    return (
      <Small>
        {kind === 'barrier'
          ? l(
              'No confirmed misses available. Missing information never counts as a miss.',
              'No hay incumplimientos confirmados disponibles. La falta de información no cuenta como incumplimiento.',
            )
          : kind === 'session'
            ? l(
                'No upcoming family sessions with assigned staff.',
                'Sin próximas sesiones familiares con personal asignado.',
              )
            : l('No past workshops available.', 'Sin talleres anteriores disponibles.')}
      </Small>
    );
  if (kind === 'boundary' && !view.options.length)
    return <Small>{l('First agree on a boundary together.', 'Primero acuerden un límite juntos.')}</Small>;
  return (
    <View style={gap}>
      {view.period ? (
        <Label>
          {kind === 'assessment' ? l('Week of ', 'Semana del ') : l('Discharge ', 'Alta ')}
          {view.period}
        </Label>
      ) : null}
      {scoped && (
        <Chips
          options={view.options.map((x) => x.id)}
          labels={Object.fromEntries(
            view.options.map((x) => [
              x.id,
              kind === 'session'
                ? new Date(x.name).toLocaleString()
                : x.at
                  ? x.name + ' · ' + new Date(x.at).toLocaleString()
                  : x.name,
            ]),
          )}
          value={ref}
          onChange={props.select}
        />
      )}
      {kind === 'assessment' && (
        <>
          <Small>
            {l(
              'Rate your own week from 1 (struggling) to 5 (going well). This is separate from your loved one’s progress.',
              'Evalúa tu propia semana del 1 (difícil) al 5 (bien). Es independiente del progreso de tu ser querido.',
            )}
          </Small>
          {trends(rows).map(({ last, prev, changes }) => (
            <Card key={last.id} tint={colors.bridgeSoft} style={gap}>
              <Label>
                {last.name} · {prev ? prev.ref + ' → ' : ''}
                {last.ref}
              </Label>
              {changes.map((x) => (
                <Small key={x.key}>
                  {labels[x.key]} · {x.before ? x.before + ' → ' : ''}
                  {x.value}
                </Small>
              ))}
            </Card>
          ))}
        </>
      )}
      {!staff && <Editor key={ref} {...props} selected={ref} current={current} />}
      {staff && !rows.length && (
        <Small>{l('No responses shared with you here.', 'No hay respuestas compartidas contigo aquí.')}</Small>
      )}
      {staff && kind !== 'liaison' && view.ai && rows.some((x) => x.ai) && (
        <Assistant key={'ai' + ref} {...props} input={{ ref }} />
      )}
      {rows.map((row) => (
        <Card style={gap} key={row.id}>
          <Label>
            {row.name} · {kind === 'assessment' ? row.ref : labels[kind]}
          </Label>
          {Object.entries(row.data).map(([key, value]) =>
            value ? (
              <Body key={key}>
                {kind === 'rehearsal' && key === 'transport' ? labels.ride : labels[key]} ·{' '}
                {choices(kind, key) ? (labels[value] ?? value) : value}
              </Body>
            ) : null,
          )}
          {row.reply && (
            <Body>
              {l('Staff reply', 'Respuesta del equipo')} · {row.reply}
            </Body>
          )}
          {staff && kind === 'liaison' && !row.reply && <Reply write={write} row={row} busy={busy} />}
          {!staff && (
            <>
              <Small>
                {row.recipient
                  ? l('Shared with ', 'Compartido con ') + (view.team.find((x) => x.id === row.recipient)?.name ?? '—')
                  : labels.private}
                {row.ai ? ' · ' + l('AI allowed', 'IA permitida') : ''}
                {row.aggregate ? ' · ' + l('Group reporting', 'Informe grupal') : ''}
              </Small>
              <ConfirmButton
                title={l('Delete and withdraw', 'Eliminar y retirar')}
                message={l(
                  'Remove this response and any reply? This cannot undo previous viewing.',
                  '¿Eliminar esta respuesta y su contestación? No se puede deshacer lo ya visto.',
                )}
                disabled={busy}
                onConfirm={() => write({ op: 'delete', prior: row.id })}
              />
            </>
          )}
        </Card>
      ))}
    </View>
  );
}

function Reply({ row, write, busy }: { row: Submission; write: Write; busy: boolean }) {
  const [reply, set] = useState('');
  const { l } = useCopy();
  return (
    <>
      <Field
        multiline
        maxLength={600}
        label={l('General information only', 'Solo información general')}
        value={reply}
        onChangeText={set}
      />
      <ConfirmButton
        title={l('Reply privately', 'Responder en privado')}
        message={l('Send to ', 'Enviar a ') + row.name + '?'}
        disabled={busy || !reply.trim()}
        onConfirm={() => write({ op: 'reply', prior: row.id, reply })}
      />
    </>
  );
}

function Editor(props: Loaded & { selected: string; current?: Submission }) {
  const { view, kind, current, write, busy, selected } = props;
  const { l, labels } = useCopy();
  const [values, edit] = useState<Answers>(() => current?.data ?? Object.fromEntries(forms[kind].map((f) => [f, ''])));
  const [recipient, sendTo] = useState('private');
  const [ai, allow] = useState('no');
  const [agg, include] = useState('no');
  const team = view.team.filter(
    (x) =>
      (!x.task || selected.startsWith(x.task + ':')) &&
      (kind !== 'session' || view.options.find((o) => o.id === selected)?.staff === x.id),
  );
  const named = team.find((x) => x.id === recipient);
  const edited = forms[kind].some((f) => values[f] !== (current?.data[f] ?? ''));
  const assessment = kind === 'assessment';
  const liaison = kind === 'liaison';
  const save = () =>
    write({
      op: 'save',
      ref: selected,
      payload: values,
      prior: current?.id,
      recipient: named?.id,
      ai: ai === 'yes',
      aggregate: agg === 'yes',
    });
  return (
    <View style={gap}>
      {kind === 'rehearsal' && (
        <Small>
          {l(
            'Answer independently. Your clinician can compare only answers shared with them.',
            'Responde por tu cuenta. El profesional solo puede comparar las respuestas que se compartan con él.',
          )}
        </Small>
      )}
      {kind === 'session' && (
        <Small>
          {l(
            'You may write “pass” for any question. Only share what feels safe.',
            'Puedes escribir «paso» en cualquier pregunta. Comparte solo lo que te resulte seguro.',
          )}
        </Small>
      )}
      {kind === 'boundary' && (
        <Body>
          {l(
            'Does this help the addiction continue or move the person closer to recovery?',
            '¿Esto ayuda a que continúe la adicción o acerca a la persona a la recuperación?',
          )}
        </Body>
      )}
      {kind === 'barrier' && (
        <Small>
          {l(
            'Only confirmed misses appear. To request help, first share that commitment with a verified provider in Aftercare.',
            'Solo se muestran incumplimientos confirmados. Para pedir ayuda, comparte primero ese compromiso con un profesional verificado en Seguimiento.',
          )}
        </Small>
      )}
      {kind === 'workshop' && (
        <Small>
          {l(
            'Rate a workshop you attended, from 1 (not helpful) to 5 (very helpful).',
            'Evalúa un taller al que asististe del 1 (nada útil) al 5 (muy útil).',
          )}
        </Small>
      )}
      {forms[kind].map((f) => {
        if (f === 'change' && !needsChange(values)) return null;
        const options = f === 'agreement' ? view.options.map((x) => x.id) : choices(kind, f);
        const label = kind === 'rehearsal' && f === 'transport' ? labels.ride : labels[f];
        const update = (value: string) => edit((a) => editAnswer(kind, a, f, value));
        return options ? (
          <View key={f} style={gap}>
            <Label>{label}</Label>
            <Chips disabled={busy} options={options} labels={labels} value={values[f]} onChange={update} />
          </View>
        ) : (
          <Field
            key={f}
            multiline
            label={label}
            maxLength={600}
            value={values[f]}
            editable={!busy}
            onChangeText={update}
          />
        );
      })}
      {kind === 'boundary' && (
        <Small>
          {l(
            'Unsure? “You’ve given me important things to consider. I need time to think. Let’s talk again in ___ hours or days.”',
            '¿Tienes dudas? «Me has dado cosas importantes para pensar. Necesito tiempo. Volvamos a hablar en ___ horas o días».',
          )}
        </Small>
      )}
      {liaison && view.ai && (
        <Assistant
          key={values.question}
          {...props}
          input={{ question: values.question }}
          disabled={!values.question.trim()}
        />
      )}
      {team.length > 0 && (
        <>
          <Label>
            {liaison
              ? l('Ask a staff member instead', 'Preguntar al equipo')
              : l('Who can read these answers?', '¿Quién puede leer estas respuestas?')}
          </Label>
          <Chips
            disabled={busy}
            options={['private', ...team.map((x) => x.id)]}
            labels={{ private: labels.private, ...Object.fromEntries(team.map((x) => [x.id, x.name])) }}
            value={recipient}
            onChange={sendTo}
          />
        </>
      )}
      {view.ai && !liaison && kind !== 'workshop' && (
        <>
          <Label>
            {l(
              'Allow AI to use this saved response for drafts for me and any chosen recipient?',
              '¿Permitir que la IA use esta respuesta para borradores para mí y el destinatario elegido?',
            )}
          </Label>
          <Chips disabled={busy} options={['no', 'yes']} labels={labels} value={ai} onChange={allow} />
        </>
      )}
      {view.reporting && (assessment || kind === 'barrier' || kind === 'workshop') && (
        <>
          <Label>
            {l(
              'Include ratings or categories in group reports and AI recommendations? No written notes.',
              '¿Incluir puntuaciones o categorías en informes de grupo y recomendaciones de IA? Sin notas escritas.',
            )}
          </Label>
          {props.alumni && assessment && (
            <Small>
              {l(
                'Also counts your lesson completions and RSVPs for the next seven days.',
                'También cuenta tus lecciones completadas y confirmaciones durante los próximos siete días.',
              )}
            </Small>
          )}
          <Chips disabled={busy} options={['no', 'yes']} labels={labels} value={agg} onChange={include} />
        </>
      )}
      {current && (
        <Small>
          {l(
            'Saving replaces the previous response, reply and permissions. Choose sharing again if desired.',
            'Guardar sustituye la respuesta, contestación y permisos anteriores. Vuelve a elegir si quieres compartir.',
          )}
        </Small>
      )}
      <ConfirmButton
        kind="secondary"
        key={[recipient, ai, agg].join('/')}
        disabled={!complete(kind, values) || busy}
        title={named ? l('Share with ', 'Compartir con ') + named.name : l('Save privately', 'Guardar en privado')}
        message={
          (named
            ? l('Send all answers to ', '¿Enviar todas las respuestas a ') + named.name
            : l('Save on your account', '¿Guardar en tu cuenta')) +
          l(' with the selected permissions?', ' con los permisos elegidos?')
        }
        onConfirm={save}
      />
      {view.ai &&
        !liaison &&
        view.items.some((row) => row.ai && (assessment || row.ref === selected)) &&
        (edited ? (
          <Small>
            {l(
              'Save your changes before requesting a new AI draft.',
              'Guarda los cambios antes de pedir otro borrador de IA.',
            )}
          </Small>
        ) : (
          <Assistant {...props} input={{ ref: selected }} />
        ))}
    </View>
  );
}

function Assistant(props: Loaded & { input: Command; disabled?: boolean }) {
  const { l, language } = useCopy();
  const { org, link, kind, quarter, staff, input } = props;
  const ai = useAiConsent();
  const [result, set] = useState<{ text?: string; source?: string; unanswered?: boolean }>();
  const [pending, wait] = useState(false);
  const [error, fail] = useState(false);
  const run = async () => {
    if (pending || !(await ai.request())) return;
    wait(true);
    set(undefined);
    fail(false);
    try {
      const value = await generate({ org, link, staff, kind, quarter, language, ...input });
      set(value);
    } catch {
      fail(true);
    } finally {
      wait(false);
    }
  };
  const liaison = kind === 'liaison';
  const title = liaison
    ? l('Find an approved answer', 'Buscar respuesta aprobada')
    : kind === 'session'
      ? l('Draft session agenda', 'Proponer agenda')
      : kind === 'rehearsal'
        ? l('Draft discussion guide', 'Preparar guía de discusión')
        : kind === 'report'
          ? l('Suggest program changes', 'Sugerir mejoras')
          : l('Review with AI', 'Revisar con IA');
  return (
    <Card style={gap} tint={colors.bridgeSoft}>
      <Small>
        {liaison
          ? l(
              'AI will match your question to approved program materials.',
              'La IA buscará en los materiales aprobados.',
            )
          : l(
              'AI uses only permitted saved data. Review the draft before acting. It is never sent automatically.',
              'La IA usa solo datos guardados autorizados. Revisa el borrador antes de actuar. Nunca se envía automáticamente.',
            )}
      </Small>
      <Button
        kind="secondary"
        title={pending ? l('Working…', 'Procesando…') : title}
        disabled={pending || props.busy || props.disabled}
        onPress={run}
      />
      {error && (
        <Small>
          {l(
            'Could not verify a draft. Try again or contact staff.',
            'No se pudo verificar un borrador. Inténtalo de nuevo o contacta al equipo.',
          )}
        </Small>
      )}
      {result?.unanswered && (
        <Body>
          {l(
            'No approved answer found. Choose a staff member below to ask directly.',
            'No hay respuesta aprobada. Elige un profesional abajo para preguntar directamente.',
          )}
        </Body>
      )}
      {result?.text && (
        <>
          <Label>{result.source ?? l('Private AI draft', 'Borrador privado de IA')}</Label>
          <Body>{result.text}</Body>
        </>
      )}
    </Card>
  );
}
async function generate(body: Command) {
  const r = await supabase?.functions.invoke('program-guide', { body });
  if (!r || r.error || !r.data) throw Error();
  return r.data;
}

function Library({ view, org, write, busy, picking }: Loaded) {
  const { l, labels } = useCopy();
  const ai = useAiConsent();
  const [allowed, allow] = useState(false);
  const [reading, spin] = useState(false);
  const [failed, fail] = useState(false);
  const [title, name] = useState('');
  const [body, set] = useState('');
  const duplicate = view.sources.some((source) => source.title === title.trim());
  return (
    <View style={gap}>
      <Small>
        {l(
          'Only general policies approved for all connected and alumni families. No patient records. Up to 10 sources, 12,000 characters each.',
          'Solo normas generales aprobadas para todas las familias actuales y de exalumnos. Sin expedientes. Hasta 10 fuentes, 12.000 caracteres cada una.',
        )}
      </Small>
      {view.ai &&
        !body &&
        (allowed ? (
          <DocSource
            onPicking={picking}
            busy={reading}
            allowText={false}
            onFiles={async (files) => {
              spin(true);
              fail(false);
              try {
                const data = await generate({
                  org,
                  link: null,
                  staff: true,
                  kind: 'library',
                  files: files.map(({ media_type, data }) => ({ media_type, data })),
                });
                set(data.text);
              } catch {
                fail(true);
              } finally {
                spin(false);
              }
            }}
          />
        ) : (
          <Button
            kind="secondary"
            title={l('Use AI to transcribe a PDF or photo', 'Transcribir PDF o foto con IA')}
            onPress={async () => allow(await ai.request())}
          />
        ))}
      {failed && (
        <Small>
          {l(
            'Could not read this material. Paste a shorter section or try again.',
            'No se pudo leer el material. Pega una sección más corta o inténtalo de nuevo.',
          )}
        </Small>
      )}
      <Field label={labels.title} maxLength={100} value={title} onChangeText={name} />
      {duplicate && (
        <Small>
          {l(
            'Choose a different title or withdraw the existing source first.',
            'Elige otro título o retira primero la fuente existente.',
          )}
        </Small>
      )}
      <Field multiline editable={!reading} label={labels.body} maxLength={12000} value={body} onChangeText={set} />
      <ConfirmButton
        kind="secondary"
        title={l('Approve and publish', 'Aprobar y publicar')}
        disabled={duplicate || reading || busy || view.sources.length >= 10 || !complete('library', { title, body })}
        message={l(
          'I checked the full text against the original and approve it for families.',
          'He comprobado el texto completo con el original y lo apruebo para las familias.',
        )}
        onConfirm={() => write({ op: 'publish', reviewed: true, payload: { title, body } })}
      />
      {view.sources.map((s) => (
        <Card key={s.id} style={gap}>
          <Label>{s.title}</Label>
          <Body>{s.body}</Body>
          <ConfirmButton
            title={l('Withdraw source', 'Retirar fuente')}
            message={l('Stop using this source?', '¿Dejar de usar esta fuente?')}
            disabled={busy}
            onConfirm={() => write({ op: 'withdraw', prior: s.id })}
          />
        </Card>
      ))}
    </View>
  );
}

function Report(props: Loaded) {
  const { l, labels } = useCopy();
  const rows = props.view.items as unknown as Metric[];
  return (
    <View style={gap}>
      <Label>{props.view.period}</Label>
      <Small>
        {l(
          'Opted-in families only. Each measure requires 10 families. Missing groups are unknown. Higher ratings are better (1–5). Alumni activity counts families with a lesson completion or RSVP, not attendance.',
          'Solo familias que aceptaron. Cada medida requiere 10 familias. Los grupos ausentes son desconocidos. 5 es la mejor puntuación. La actividad cuenta familias con una lección completada o confirmación de asistencia, no asistencia real.',
        )}
      </Small>
      {rows.map((r, i) => (
        <Card key={i} style={gap}>
          <Label>
            {labels[r.metric]} · {r.metric === 'workshop' ? r.category : (labels[r.category] ?? r.category)}
          </Label>
          <Body>
            {labels[r.dimension] ?? ''} {r.rating !== null ? r.rating + ' / 5 · ' : ''}
            {r.families} {l('families', 'familias')}
          </Body>
        </Card>
      ))}
      {!rows.length ? (
        <Small>{l('No reportable groups this quarter.', 'No hay grupos suficientes este trimestre.')}</Small>
      ) : props.view.ai ? (
        <Assistant {...props} input={{}} />
      ) : null}
    </View>
  );
}
