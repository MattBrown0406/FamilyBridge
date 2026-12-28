import { useState, useRef, useEffect } from 'react';
import { useTranslation } from 'react-i18next';
import { View, Switch } from 'react-native';
import { Body, Button, Card, Chips, Field, H2, Label, Row, Small } from '@/components/ui';
import { supabase } from '@/lib/supabase';
import { space } from '@/theme';

const groups = {
  need: {
    boundaries: ['Boundaries', 'Límites'],
    communication: ['Communication', 'Comunicación'],
    support: ['Support', 'Apoyo'],
    money: ['Money', 'Dinero'],
    personal: ['My own wellbeing', 'Mi bienestar'],
    preparation: ['Preparing to talk', 'Prepararme para hablar'],
    home: ['Home', 'Hogar'],
    accountability: ['Follow-through', 'Cumplimiento'],
  },
  obstacle: {
    time: ['Time', 'Tiempo'],
    uncertainty: ['Uncertainty', 'Incertidumbre'],
    conflict: ['Conflict', 'Conflicto'],
    pressure: ['Pressure', 'Presión'],
    exhaustion: ['Exhaustion', 'Agotamiento'],
    none: ['None today', 'Ninguno hoy'],
  },
  strength: {
    listening: ['Listening', 'Escuchar'],
    organizing: ['Organizing', 'Organizar'],
    consistency: ['Consistency', 'Constancia'],
    asking: ['Asking for help', 'Pedir ayuda'],
    reflection: ['Reflection', 'Reflexión'],
    unsure: ['Still exploring', 'Aún no sé'],
  },
  help: {
    rehearse: ['Practice together', 'Practicar juntos'],
    written: ['Written steps', 'Pasos escritos'],
    partner: ['A support partner', 'Alguien que me apoye'],
    pause: ['More time', 'Más tiempo'],
    private: ['Private conversation', 'Conversación privada'],
  },
  confidence: { 1: ['1', '1'], 2: ['2', '2'], 3: ['3', '3'], 4: ['4', '4'], 5: ['5', '5'] },
};
const questions = {
  need: ['What would you like help with?', '¿En qué necesitas ayuda?'],
  obstacle: ['What gets in the way?', '¿Qué te lo dificulta?'],
  strength: ['What can you draw on?', '¿Cuál es tu fortaleza?'],
  help: ['What would make this easier?', '¿Qué te ayudaría?'],
  confidence: ['Confidence in taking one step (1 low, 5 high)', 'Confianza para dar un paso (1 baja, 5 alta)'],
};
const gap = { gap: space(2) };
type Plan = {
  plan: string;
  provider: string;
  reference: string;
  job?: string;
  allowInvites: boolean;
  aiAllowed: boolean;
  expires: string | null;
  last: string | null;
};
function MemberForm({
  plan,
  manager,
  submit,
  busy,
}: {
  plan: Plan;
  manager: boolean;
  submit: (action: string, input?: object) => void;
  busy: boolean;
}) {
  const { i18n } = useTranslation();
  const lang = i18n.language.startsWith('es') ? 1 : 0;
  const tr = (en: string, es: string) => (lang ? es : en);
  const [answers, set] = useState<Record<string, string>>({});
  const [alias, name] = useState(''),
    [consent, agree] = useState(false),
    [ai, allow] = useState(false);
  const fields = Object.keys(groups) as (keyof typeof groups)[];
  const until = plan.expires ? new Date(plan.expires).toLocaleDateString() : '';
  function change() {
    agree(false);
    allow(false);
  }
  return (
    <Card style={gap}>
      <H2>
        {plan.provider} · {plan.reference}
      </H2>
      {plan.job && (
        <Small>
          {tr('Suggested support role', 'Función de apoyo sugerida')} ·{' '}
          {
            (
              {
                participant: tr('Participant', 'Participante'),
                coordinator: tr('Coordinator', 'Coordinación'),
                support: tr('Support partner', 'Persona de apoyo'),
                transport: tr('Transportation', 'Transporte'),
                boundaries: tr('Boundary support', 'Apoyo con límites'),
              } as Record<string, string>
            )[plan.job]
          }
        </Small>
      )}
      {manager && (
        <>
          <Small>
            {tr(
              'Allow this professional to send individual invitations? You still approve who joins. Turning this off cancels unused links.',
              '¿Permites invitaciones individuales del profesional? Tú apruebas quién entra. Al desactivar, se cancelan los enlaces sin usar.',
            )}
          </Small>
          <Button
            small
            kind="secondary"
            disabled={busy}
            title={
              plan.allowInvites
                ? tr('Stop invitations', 'Detener invitaciones')
                : tr('Allow invitations', 'Permitir invitaciones')
            }
            onPress={() => submit(plan.allowInvites ? 'block' : 'allow')}
          />
        </>
      )}
      {until ? (
        <>
          <Body>{tr('Optional personal check-in', 'Consulta personal opcional')}</Body>
          <Small>
            {tr(
              'Only share your own experience. Use a nickname. Each submission adds to your history for this professional until ',
              'Comparte solo tu experiencia. Usa un apodo. Cada respuesta se añade al historial del profesional hasta el ',
            )}
            {until}.
          </Small>
          {plan.last && (
            <Small>
              {tr('Last shared', 'Último envío')} · {new Date(plan.last).toLocaleString()}
            </Small>
          )}
          <Field
            label={tr('Nickname for this report', 'Apodo para este informe')}
            value={alias}
            maxLength={30}
            onChangeText={(v) => {
              name(v);
              change();
            }}
          />
          {fields.map((k) => (
            <View key={k} style={gap}>
              <Label>{questions[k][lang]}</Label>
              <Chips
                options={Object.keys(groups[k])}
                labels={Object.fromEntries(Object.entries(groups[k]).map(([key, v]) => [key, v[lang]]))}
                value={answers[k] || null}
                onChange={(v) => {
                  set({ ...answers, [k]: v });
                  change();
                }}
              />
            </View>
          ))}
          <Row>
            <Small style={{ flex: 1 }}>
              {tr(
                'Share my nickname, check-ins and assigned task progress with this professional in ReferralFit. Other family members do not see my check-ins.',
                'Compartir mi apodo, respuestas y progreso de tareas con este profesional en ReferralFit. La familia no verá mis respuestas.',
              )}
            </Small>
            <Switch
              accessibilityLabel={tr('Share my check-in', 'Compartir respuestas')}
              value={consent}
              onValueChange={(v) => {
                agree(v);
                allow(false);
              }}
            />
          </Row>
          {plan.aiAllowed && consent && (
            <Row>
              <Small style={{ flex: 1 }}>
                {tr(
                  'Optional. Allow Anthropic AI to use my structured responses and task progress without my nickname to suggest individual support and shared family priorities.',
                  'Opcional. Permitir a la IA de Anthropic usar mis respuestas y progreso sin mi apodo para sugerir apoyo individual y prioridades familiares.',
                )}
              </Small>
              <Switch
                accessibilityLabel={tr('Allow AI suggestions', 'Permitir sugerencias de IA')}
                value={ai}
                onValueChange={allow}
              />
            </Row>
          )}
          <Button
            small
            disabled={busy || !consent || !alias.trim() || fields.some((k) => !answers[k])}
            title={tr('Share this check-in', 'Enviar mis respuestas')}
            onPress={() => submit('checkin', { ...answers, alias, consent, ai })}
          />
        </>
      ) : (
        <Small>
          {tr(
            'Personal check-ins are available only while separate progress sharing is active.',
            'Las consultas personales requieren permiso activo para compartir el progreso.',
          )}
        </Small>
      )}
      <Small>
        {tr(
          'Withdrawing deletes your private check-in history and unpublished personal suggestions. Already assigned family tasks remain.',
          'Al retirar el permiso se borran tus respuestas y propuestas personales sin publicar. Las tareas asignadas permanecen.',
        )}
      </Small>
      <Button
        small
        disabled={busy}
        kind="ghost"
        title={tr('Withdraw my personal details', 'Retirar mis datos personales')}
        onPress={() => submit('withdraw')}
      />
    </Card>
  );
}
export function FamilyPlan({ link, manager }: { link: string; manager: boolean }) {
  const { i18n } = useTranslation();
  const es = i18n.language.startsWith('es');
  const [plans, set] = useState<Plan[]>(),
    [busy, wait] = useState(false),
    [message, say] = useState('');
  const lock = useRef(false);
  async function run(action: string, id?: string, input?: object) {
    if (lock.current || !supabase) return;
    lock.current = true;
    wait(true);
    say('');
    try {
      if (action !== 'list') {
        const r = await supabase.rpc('rf_member_plan', {
          p_link: link,
          p_action: action,
          p_plan: id,
          p_input: input ?? {},
        });
        if (r.error || !r.data?.ok) throw Error();
        say(es ? 'Actualizado.' : 'Updated.');
      }
      const r = await supabase.rpc('rf_member_plan', { p_link: link, p_action: 'list' });
      if (r.error || !Array.isArray(r.data)) throw Error();
      set(r.data);
    } catch {
      set(undefined);
      say(es ? 'Vuelve a comprobar el permiso y la conexión.' : 'Check sharing permission and reconnect.');
    } finally {
      wait(false);
      lock.current = false;
    }
  }
  return (
    <View style={gap}>
      <Button
        kind="secondary"
        small
        disabled={busy}
        title={
          plans
            ? es
              ? 'Cerrar plan'
              : 'Close plan'
            : es
              ? 'Apoyo personal y permisos'
              : 'Personal support and permissions'
        }
        onPress={() => (plans ? set(undefined) : void run('list'))}
      />
      {!!message && <Small>{message}</Small>}
      {plans?.length === 0 && <Small>{es ? 'No hay un plan conectado.' : 'No connected plan yet.'}</Small>}
      {plans?.map((p) => (
        <MemberForm
          key={[p.plan, p.last, p.allowInvites, p.aiAllowed, p.expires].join(':')}
          busy={busy}
          plan={p}
          manager={manager}
          submit={(act, input) => void run(act, p.plan, input)}
        />
      ))}
    </View>
  );
}
type Step = {
  id: string;
  recipient: string | null;
  stage: string;
  title: string;
  detail: string;
  days: number;
  expires: string;
};
function Review({
  step,
  run,
  busy,
}: {
  step: Step;
  run: (a: string, id: string, input?: object) => void;
  busy: boolean;
}) {
  const [title, name] = useState(step.title),
    [detail, edit] = useState(step.detail),
    [days, due] = useState(String(step.days)),
    [checked, confirm] = useState(false);
  return (
    <Card style={gap}>
      <Label>
        {step.stage} · {step.recipient || 'Whole family'}
      </Label>
      <Small>Private until approved. Review by {new Date(step.expires).toLocaleDateString()}.</Small>
      <Field
        label="Task"
        value={title}
        maxLength={100}
        onChangeText={(v) => {
          confirm(false);
          name(v);
        }}
      />
      <Field
        label="Guidance for the family"
        multiline
        maxLength={800}
        value={detail}
        onChangeText={(v) => {
          confirm(false);
          edit(v);
        }}
      />
      <Label>Due in days</Label>
      <Chips
        options={['1', '3', '7', '14']}
        value={days}
        onChange={(v) => {
          confirm(false);
          due(v);
        }}
      />
      <Row>
        <Small style={{ flex: 1 }}>
          Every family member, including the person in recovery, may see this assignment. I checked the recipient,
          timing and wording and approve sharing with the family.
        </Small>
        <Switch accessibilityLabel="Approve family visibility" value={checked} onValueChange={confirm} />
      </Row>
      <Button
        disabled={busy || !checked || !title.trim() || !detail.trim()}
        title="Assign to family plan"
        onPress={() => run('approve', step.id, { title, detail, days: Number(days), confirmed: checked })}
      />
      <Button
        small
        disabled={busy}
        kind="ghost"
        title="Discard suggestion"
        onPress={() => run('discard', step.id)}
      />
    </Card>
  );
}
export function PlanReview({ link }: { link: string }) {
  const [data, set] = useState<{ attached: boolean; steps: Step[]; reference: string }>(),
    [message, say] = useState(''),
    [busy, wait] = useState(false),
    [confirm, ask] = useState(false);
  const lock = useRef(false);
  async function run(action: string, id?: string, input?: object) {
    if (!supabase || lock.current) return;
    lock.current = true;
    wait(true);
    say('');
    ask(false);
    try {
      if (action !== 'read') {
        const r = await supabase.rpc('rf_plan_review', {
          p_link: link,
          p_action: action,
          p_step: id ?? null,
          p_input: input ?? {},
        });
        if (r.error || !r.data?.ok) throw Error();
        say(
          action === 'approve'
            ? 'Assigned. Refresh family tasks to see the update.'
            : action === 'detach'
              ? 'Disconnected. Assigned tasks remain.'
              : 'Discarded.',
        );
      }
      const res = await supabase.rpc('rf_plan_review', { p_link: link, p_action: 'read' });
      if (res.error || !res.data) throw Error();
      set(res.data);
    } catch {
      set(undefined);
      say('Could not confirm. Recheck access and refresh before retrying.');
    } finally {
      lock.current = false;
      wait(false);
    }
  }
  useEffect(() => {
    if (data) {
      const remaining = data.steps?.map((step) => Date.parse(step.expires) - Date.now()) ?? [];
      const timer = setTimeout(() => set(undefined), Math.max(0, Math.min(300000, ...remaining)));
      return () => clearTimeout(timer);
    }
  }, [data]);
  return (
    <View style={gap}>
      <Button
        kind="secondary"
        small
        title={data ? 'Hide plan review' : 'Review ReferralFit plan updates'}
        disabled={busy}
        onPress={() => (data ? set(undefined) : void run('read'))}
      />
      {!!message && <Small>{message}</Small>}
      {data &&
        (data.attached ? (
          <>
            <Body>Connected · {data.reference}</Body>
            {!data.steps.length && <Small>No updates awaiting review.</Small>}
            {data.steps.map((step) => (
              <Review step={step} key={step.id} busy={busy} run={run} />
            ))}
            {confirm && (
              <Small>
                Remove the connection, check-ins, pending invitations and drafts, and stop progress sharing? Already
                assigned tasks remain.
              </Small>
            )}
            <Button
              small
              disabled={busy}
              kind="ghost"
              title={confirm ? 'Confirm disconnect' : 'Disconnect this plan'}
              onPress={() => (confirm ? void run('detach') : ask(true))}
            />
            {confirm && <Button kind="ghost" small title="Cancel" onPress={() => ask(false)} />}
          </>
        ) : (
          <Small>Attach the group from the ReferralFit draft first.</Small>
        ))}
    </View>
  );
}
type Notice = {
  reference: string;
  waiting: number;
  expires: string | null;
  completed: string | null;
  overdue: number;
};
export function PlanNotices({ org }: { org: string }) {
  const [items, set] = useState<Notice[]>([]);
  useEffect(() => {
    let current = true;
    async function load() {
      if (!supabase) return;
      try {
        const r = await supabase.rpc('rf_plan_notices', { p_org: org });
        if (current) set(!r.error && Array.isArray(r.data) ? r.data : []);
      } catch {
        if (current) set([]);
      }
    }
    void load();
    const timer = setInterval(() => void load(), 60000);
    return () => {
      current = false;
      clearInterval(timer);
    };
  }, [org]);
  return (
    <>
      {items.map((n) => {
        const soon = n.expires && Date.parse(n.expires) - Date.now() < 7 * 86400000;
        const done = n.completed && Date.now() - Date.parse(n.completed) < 7 * 86400000;
        if (!n.waiting && !n.overdue && !soon && !done) return null;
        return (
          <Card key={n.reference} style={gap}>
            <Label>ReferralFit · {n.reference}</Label>
            {!!n.waiting && <Body>{n.waiting} plan updates ready for review in family Tasks</Body>}
            {!!n.overdue && <Small>{n.overdue} past due. Check for barriers.</Small>}
            {!!done && <Small>Plan step completed {new Date(n.completed!).toLocaleDateString()}</Small>}
            {!!soon && <Small>Progress permission ends {new Date(n.expires!).toLocaleDateString()}</Small>}
          </Card>
        );
      })}
    </>
  );
}
