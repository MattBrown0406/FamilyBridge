import { addDays, dayKey, parseDay } from '../../lib/dayKeys';

export type L = (en: string, es: string) => string;
export type Person = { id: string; name: string };
export type Link = Person & {
  family: string;
  familyName: string;
  live: boolean;
  academy: boolean;
  primary?: boolean;
  lead?: string;
  pending?: number;
};
export type Notice = {
  id: string;
  category: number;
  source: string;
  stamp: string;
  card?: string;
  evidence?: { open: number; total: number; days: string[] };
};
export type Settings = {
  enabled: number[];
  cadence: number;
  mentions: boolean;
  weekly: boolean;
  weekends: boolean;
  quiet_start: number | null;
  quiet_end: number | null;
  muted_until: string | null;
  family_id?: string;
};
export const defaults: Settings = {
  enabled: [],
  cadence: 15,
  mentions: false,
  weekly: false,
  weekends: true,
  quiet_start: 21,
  quiet_end: 8,
  muted_until: null,
};
export type Entry = {
  id: string;
  kind: string;
  title: string;
  body: string;
  created: string;
  mine: boolean;
  audience: string;
  name?: string;
  org?: string;
  step?: number;
  due?: string;
  assigned?: string;
  subject?: string;
  closed?: boolean;
  replies?: { mine: boolean; name?: string; message: string }[];
};
export type Snapshot = {
  self: string;
  owner: boolean;
  plus: boolean;
  academy: boolean;
  live: boolean;
  labs: boolean;
  people: Person[];
  lessons: Person[];
  links: Link[];
  cards: Entry[];
  alerts: Notice[];
  prefs?: Settings;
};
export type Command = {
  op: string;
  id?: string;
  kind?: string;
  body?: string;
  title?: string;
  step?: number;
  org?: string;
  subject?: string;
  due?: string;
  share?: string;
  response?: string;
} & Partial<Settings>;
export type Panel = {
  l: L;
  data: Snapshot;
  busy: boolean;
  send: (cmd: Command) => Promise<boolean>;
  practice: boolean;
  presenting?: boolean;
  family?: string;
  demo: boolean;
  select: (page: string) => void;
};
export const categoryNames = (l: L) => [
  '',
  l('Family chat', 'Chat familiar'),
  l('Verified lab results', 'Resultados verificados'),
  l('Patterns for review', 'Patrones para revisar'),
  l('Caregiver relief', 'Relevo del cuidador'),
  l('Discharge preparation', 'Preparación para el alta'),
  l('Appointments and bookings', 'Citas y reservas'),
  l('Follow-up and questions', 'Seguimiento y preguntas'),
  l('Information releases', 'Autorizaciones'),
  l('Lessons and workshops', 'Lecciones y talleres'),
  l('Alumni outreach', 'Contacto de exalumnos'),
  l('Progress and encouragement', 'Avances y ánimo'),
  l('Homework', 'Tareas'),
  l('Admissions and coordination', 'Admisión y coordinación'),
  l('Decisions and agreements', 'Decisiones y acuerdos'),
  l('Important dates', 'Fechas importantes'),
];

export function toggled<T>(values: T[], key: T) {
  return values.includes(key) ? values.filter((v) => v !== key) : [...values, key];
}
export function validDay(day: string) {
  return /^\d{4}-\d{2}-\d{2}$/.test(day) && dayKey(parseDay(day)) === day;
}
export const future = (n: number) => dayKey(addDays(new Date(), n));
export const pages = (l: L): Record<string, string> => ({
  home: l('Support center', 'Centro de apoyo'),
  alerts: l('Notifications', 'Notificaciones'),
  prefs: l('Push settings', 'Configuración de avisos'),
  road: l('Recovery roadmap', 'Camino de recuperación'),
  trial: l('Try an agreement', 'Probar un acuerdo'),
  support: l('How to support me', 'Cómo apoyarme'),
  repair: l('Relationship repair', 'Reparar relaciones'),
  scenario: l('What if…?', '¿Y si…?'),
  readiness: l('Getting ready for home', 'Prepararse para volver'),
  question: l('Questions for the team', 'Preguntas al equipo'),
  faq: l('Common questions', 'Preguntas frecuentes'),
  lesson: l('Family orientation', 'Orientación familiar'),
  packet: l('Handoff summary', 'Resumen para el nuevo equipo'),
  coverage: l('Team coverage', 'Cobertura del equipo'),
  note: l('Internal notes', 'Notas internas'),
  consent: l('AI check-ins and permissions', 'Seguimiento con IA y permisos'),
  labs: l('Lab permissions', 'Permisos del laboratorio'),
  outreach: l('Alumni check-ins', 'Contacto de exalumnos'),
  relief: l('Ask a helper', 'Pedir apoyo'),
  win: l('Share progress', 'Compartir avances'),
  date: l('Important dates', 'Fechas importantes'),
  coordination: l('Plan an admission or intervention', 'Planificar ingreso o intervención'),
  celebrate: l('Celebrate progress', 'Celebrar avances'),
  suggest: l('Suggest a stage', 'Sugerir etapa'),
  join: l('Join orientation', 'Inscribirme'),
  invite: l('Alumni invitation', 'Invitación para exalumnos'),
  hours: l('Office hours', 'Horario de atención'),
  interval: l('Outreach interval', 'Intervalo de contacto'),
});

// Demo actions stay in memory and never call the live API.
export function preview(d: Snapshot, c: Command): Snapshot {
  const id = String(Date.now());
  if (c.op === 'prefs') return { ...d, prefs: { ...defaults, ...c } };
  if (c.op === 'inherit') return { ...d, prefs: undefined };
  if (c.op === 'feedback') return { ...d, alerts: d.alerts.filter((a) => a.id !== c.id) };
  if (c.op === 'remove') return { ...d, cards: d.cards.filter((v) => v.id !== c.id) };
  if (c.op === 'create') {
    const singleton = ['road', 'join', 'consent', 'labs', 'hours', 'interval', 'outreach', 'coverage'].includes(
      c.kind!,
    );
    const card: Entry = {
      ...c,
      id,
      created: new Date().toISOString(),
      kind: c.kind!,
      mine: true,
      title: c.title!,
      body: c.body ?? '',
      audience: c.share === 'yes' ? 'family' : c.org ? 'practice' : 'private',
      assigned: c.kind === 'coverage' ? c.subject : undefined,
    };
    return { ...d, cards: [card, ...d.cards.filter((v) => !(singleton && v.kind === c.kind && v.org === c.org))] };
  }
  return {
    ...d,
    cards: d.cards.map((v) =>
      v.id !== c.id
        ? v
        : c.op === 'close'
          ? { ...v, closed: true }
          : c.op === 'assign'
            ? { ...v, assigned: c.subject }
            : { ...v, replies: [...(v.replies ?? []).filter((a) => !a.mine), { mine: true, message: c.body! }] },
    ),
  };
}
