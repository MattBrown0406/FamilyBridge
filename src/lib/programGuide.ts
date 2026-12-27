export const forms = {
  rehearsal: ['refusesIOP', 'rent', 'intoxicated', 'transport'],
  liaison: ['question'],
  assessment: [
    'avoidEnabling',
    'boundaries',
    'sleep',
    'emotionalHealth',
    'communication',
    'financialStability',
    'independence',
  ],
  barrier: ['commitment', 'reason', 'detail'],
  session: ['improved', 'hurts', 'hardToDiscuss', 'goal'],
  boundary: ['agreement', 'effect', 'enabled', 'harmed', 'change'],
  workshop: ['helpful'],
  library: ['title', 'body'],
  report: [],
};
export type Kind = keyof typeof forms;
export type Answers = Record<string, string>;
export type Option = { id: string; name: string; at?: string; staff?: string; task?: string };
export type Submission = {
  id: string;
  ref: string;
  data: Answers;
  name: string;
  author: string;
  ai: boolean;
  recipient: string | null;
  reply: string | null;
  aggregate: boolean;
};
export type Metric = { metric: string; category: string; dimension: string; families: number; rating: number | null };
export type Snapshot = {
  items: Submission[];
  options: Option[];
  team: Option[];
  period: string;
  reporting: boolean;
  ai: boolean;
  sources: { id: string; title: string; body: string }[];
};
export const rating = ['1', '2', '3', '4', '5'];
export function choices(kind: Kind, field: string) {
  if (kind === 'assessment' || kind === 'workshop') return rating;
  if (field === 'effect') return ['helped', 'mixed', 'worse', 'unsure'];
  if (field === 'reason') return ['transport', 'cost', 'childcare', 'schedule', 'anxiety', 'other'];
  if (field === 'commitment') return ['meeting', 'appointment', 'support', 'routine', 'other'];
  if (field === 'enabled' || field === 'harmed') return ['yes', 'no', 'unsure'];
}
export function needsChange(a: Answers) {
  return a.enabled === 'yes' || a.harmed === 'yes';
}
// Keep the chosen occurrence across refreshes and saves, but never use a
// stale reference when a task has been corrected or a session canceled.
export function selectedOption(options: Option[], selection: string) {
  return options.some((item) => item.id === selection) ? selection : (options[0]?.id ?? '');
}

export function editAnswer(kind: Kind, answers: Answers, field: string, value: string): Answers {
  if (kind === 'boundary' && field === 'agreement' && answers.agreement !== value) {
    return { agreement: value, effect: '', enabled: '', harmed: '', change: '' };
  }
  const next = { ...answers, [field]: value };
  if (kind === 'boundary' && !needsChange(next)) next.change = '';
  return next;
}

export function complete(kind: Kind, a: Answers) {
  return forms[kind].every(
    (f) =>
      f === 'detail' ||
      (f === 'change' && !needsChange(a)) ||
      (a[f]?.trim().length >= (f === 'title' ? 2 : f === 'body' ? 5 : 1) &&
        (!choices(kind, f) || choices(kind, f)?.includes(a[f]))),
  );
}
export function trends(rows: Submission[]) {
  // Compare the two most recent submitted weeks for the same participant only.
  const history = new Map<string, Submission[]>();
  for (const row of rows) history.set(row.author, [...(history.get(row.author) ?? []), row]);
  return Array.from(history.values()).map((group) => {
    const [last, prev] = group.sort((a, b) => b.ref.localeCompare(a.ref));
    return {
      last,
      prev,
      changes: forms.assessment.map((key) => ({ key, value: last.data[key], before: prev?.data[key] })),
    };
  });
}
export const copy = (l: (en: string, es: string) => string): Answers => ({
  rehearsal: l('Discharge rehearsal', 'Ensayo del alta'),
  liaison: l('Ask the program', 'Preguntar al programa'),
  assessment: l('My family recovery', 'Mi recuperación familiar'),
  barrier: l('Aftercare obstacles', 'Obstáculos tras el alta'),
  session: l('Prepare for a session', 'Preparar una sesión'),
  boundary: l('Review a boundary', 'Revisar un límite'),
  workshop: l('Workshop feedback', 'Evaluar un taller'),
  library: l('Approved materials', 'Materiales aprobados'),
  report: l('Quarterly insights', 'Análisis trimestral'),
  refusesIOP: l(
    'What would you do if they refused intensive outpatient care?',
    '¿Qué harías si rechazaran el tratamiento ambulatorio intensivo?',
  ),
  rent: l('How would you respond to a request for rent money?', '¿Qué dirías si pidieran dinero para el alquiler?'),
  intoxicated: l(
    'If they arrived home intoxicated, how would you keep everyone safe?',
    'Si llegaran a casa bajo los efectos de sustancias, ¿cómo protegerías a todos?',
  ),
  transport: l('Transportation', 'Transporte'),
  ride: l('What is the backup if a ride falls through?', '¿Qué harías si falla el transporte?'),
  question: l(
    'Ask about general policies or logistics. Leave out names and personal health details.',
    'Pregunta sobre normas o logística. Omite nombres y datos de salud personales.',
  ),
  avoidEnabling: l('Avoiding enabling', 'Evitar facilitar la adicción'),
  boundaries: l('Holding boundaries', 'Mantener límites'),
  sleep: l('Restful sleep', 'Sueño reparador'),
  emotionalHealth: l('Emotional wellbeing', 'Bienestar emocional'),
  communication: l('Communication', 'Comunicación'),
  financialStability: l('Financial stability', 'Estabilidad financiera'),
  independence: l('Healthy independence', 'Independencia saludable'),
  commitment: l('What kind of commitment was missed?', '¿Qué tipo de compromiso se incumplió?'),
  meeting: l('Meeting', 'Reunión'),
  appointment: l('Appointment', 'Cita'),
  support: l('Support contact', 'Contacto de apoyo'),
  routine: l('Daily routine', 'Rutina diaria'),
  reason: l('What got in the way?', '¿Qué lo impidió?'),
  cost: l('Cost', 'Costo'),
  childcare: l('Childcare', 'Cuidado infantil'),
  schedule: l('Scheduling', 'Horario'),
  anxiety: l('Anxiety', 'Ansiedad'),
  other: l('Other', 'Otro'),
  detail: l('What would help? (optional)', '¿Qué ayudaría? (opcional)'),
  improved: l('What has improved?', '¿Qué ha mejorado?'),
  hurts: l('What still hurts?', '¿Qué sigue doliendo?'),
  hardToDiscuss: l('What feels difficult to bring up?', '¿Qué te cuesta mencionar?'),
  goal: l('What would you like to leave with?', '¿Qué esperas llevarte de la sesión?'),
  agreement: l('Choose a boundary everyone agreed to', 'Elige un límite acordado por todos'),
  enabled: l(
    'Have I enabled the addiction financially, emotionally or by staying silent?',
    '¿He facilitado la adicción con dinero, emocionalmente o al guardar silencio?',
  ),
  harmed: l(
    'Have I been harmed financially, emotionally or physically, including sleep, nutrition or self-care?',
    '¿Me ha perjudicado económica, emocional o físicamente, incluso en mi sueño, alimentación o cuidado personal?',
  ),
  change: l(
    'What do I need to change to avoid enabling or being harmed?',
    '¿Qué debo cambiar para no facilitar la adicción o sufrir daños?',
  ),
  effect: l(
    'How has holding this boundary affected your wellbeing and recovery support?',
    '¿Cómo ha afectado este límite a tu bienestar y al apoyo a la recuperación?',
  ),
  helped: l('Helped', 'Ha ayudado'),
  mixed: l('Mixed', 'Mixto'),
  worse: l('Made things harder', 'Lo ha dificultado'),
  yes: l('Yes', 'Sí'),
  no: 'No',
  unsure: l('Unsure', 'No sé'),
  private: l('Only me', 'Solo yo'),
  helpful: l('How helpful was this workshop?', '¿Qué tan útil fue el taller?'),
  title: l('Source title', 'Título de la fuente'),
  body: l('Policy text • use blank lines between topics', 'Normas • separa los temas con líneas en blanco'),
  alumni: l('Alumni participation', 'Participación de exalumnos'),
  postDischarge: l('Days after discharge', 'Días tras el alta'),
});
