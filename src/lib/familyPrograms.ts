import { addDays, dayKey, parseDay } from './dayKeys';
import type { FamilyFocus, FamilyState, Member, Pact } from '@/types';

export const tracks = ['prepare', 'home', 'month', 'work', 'finances', 'return', 'six', 'year'] as const;
export type Track = typeof tracks[number];
export const scenarios = ['money', 'housing', 'ride'] as const;
export type Scenario = typeof scenarios[number];
export const slots = ['morning', 'afternoon', 'evening'] as const;
export const tasks = ['calls', 'rides', 'meals'] as const;
export interface Shift {
  owner: string;
  day: string;
  slot: typeof slots[number];
  task: typeof tasks[number];
  volunteer?: string | null;
}
interface Vote { answer: number; endorse?: number | null }
interface Comparison extends Vote { counts: number[]; support: number[] }
type Steps = Record<string, string>;
export interface Programs { steps: Steps; votes: Record<string, Comparison>; shifts: Shift[] }
export type Command =
  | { op: 'read' }
  | { op: 'set'; key: string; value: string }
  | { op: 'clear'; key: string }
  | { op: 'answer' | 'endorse'; key: string; value: number }
  | ({ op: 'request' | 'take' | 'release' | 'cancel' } & Shift);

export function suggestedTrack(state: Pick<FamilyState, 'stage' | 'focus' | 'recoveryStartDay' | 'recoveryStartSaved'>, today: string): Track {
  if (state.stage === 'treatment') return 'home';
  if (state.stage === 'active') return state.focus === 'relapse' ? 'return' : 'prepare';
  const start = state.recoveryStartSaved === undefined ? state.recoveryStartDay : state.recoveryStartSaved;
  if (start) {
    const date = parseDay(start);
    // Calendar anniversaries, clamped to the last day of the destination month.
    const reached = (months: number) => {
      const end = new Date(date.getFullYear(), date.getMonth() + months + 1, 0);
      end.setDate(Math.min(date.getDate(), end.getDate()));
      return dayKey(end) <= today;
    };
    if (reached(12)) return 'year';
    if (reached(6)) return 'six';
  }
  return state.focus === 'money' ? 'finances' : 'month';
}

export const focusTools: Record<FamilyFocus, string> = {
  safety: 'crisis', treatment: 'treatment-plan', talking: 'talk-plan', money: 'finances',
  boundaries: 'boundaries', relapse: 'relapse-plan', myself: 'support',
};
export const roundKey = (day: string, topic: Scenario, pact?: Pact) =>
  day.slice(0, 7) + ':' + topic + (pact?.body.answers[topic]?.trim() ? ':' + pact.version : '');

export function consensus(vote: Comparison) {
  const total = vote.counts.reduce((a, b) => a + b, 0);
  return { total, agreed: total >= 2 ? vote.support.findIndex(n => n === total) : -1 };
}

export function loadLevel(score: number) {
  return score >= 6 ? 'high' : score >= 3 ? 'medium' : 'low';
}

export const monthKey = (today: string, offset: number) => {
  const d = parseDay(today);
  return dayKey(new Date(d.getFullYear(), d.getMonth() + offset, 1)).slice(0, 7);
};

export function impact(state: Pick<FamilyState, 'boundaries' | 'goals' | 'familyMeetings'>, steps: Steps,
  month: string, now: Date, alignment: number | null) {
  const inMonth = (d: string) => d.startsWith(month + '-') && d <= dayKey(now);
  const logs = state.boundaries.flatMap(b => b.log).filter(l => inMonth(l.day));
  const meetings = state.familyMeetings.filter(m => new Date(m.heldAt) <= now && inMonth(dayKey(new Date(m.heldAt)))).length;
  const loads = Object.entries(steps).filter(([k]) => k.startsWith('load:') && inMonth(k.slice(5))).map(([,s]) => Number(s));
  // Goals have a due day but no completion timestamp. Report current status by due month.
  const goals = state.goals.filter(g => g.dueDay && inMonth(g.dueDay) && g.steps.length);
  return {
    alignment, meetings,
    held: logs.length ? Math.round(100 * logs.filter(l => l.held).length / logs.length) : null,
    load: loads.length ? Math.round(10 * loads.reduce((a, b) => a + b, 0) / loads.length) / 10 : null,
    goals: goals.length ? goals.filter(g => g.steps.every(step => step.done)).length : null,
    due: goals.length, logs: logs.length, entries: loads.length,
  };
}

export function priorities(metrics: ReturnType<typeof impact>) {
  const { alignment, meetings, held, load, goals, due } = metrics;
  const ranks = [
    ['load', load == null ? 3 : load >= 6 ? 10 : load >= 3 ? 5 : 1],
    ['held', held == null ? 4 : held < 75 ? 8 : 2],
    ['alignment', alignment == null ? 5 : alignment < 75 ? 7 : 2],
    ['meetings', meetings === 0 ? 6 : 1],
    ['goals', goals == null || goals < due ? 4 : 1],
  ] as const;
  return [...ranks].sort((a,b) => b[1] - a[1]).slice(0,3).map(([key]) => key);
}

// Only the seeded demo stores all personas together. Live counts are computed inside helper_programs.
export interface DemoPrograms {
  steps: Record<string, Steps>;
  votes: Record<string, Record<string, Vote>>;
  shifts: Shift[];
}
export const emptyDemo = (): DemoPrograms => ({ steps: {}, votes: {}, shifts: [] });
export function demoSnapshot(data: DemoPrograms, id: string, members: Member[], day: string): Programs {
  const active = new Set(members.filter(m => !m.left && m.status !== 'pending' && !['professional','recovery'].includes(m.role)).map(m => m.id));
  const votes: Programs['votes'] = {};
  for (const [key, answers] of Object.entries(data.votes)) {
    if (!answers[id] || !active.has(id) || !key.startsWith(day.slice(0,7) + ':')) continue;
    const group = Object.entries(answers).filter(([who]) => active.has(who)).map(([,a]) => a);
    const tally = (field: keyof Vote) => [0,1,2].map(i => group.filter(a => a[field] === i).length);
    votes[key] = { ...answers[id], counts: tally('answer'), support: tally('endorse') };
  }
  const last = dayKey(addDays(parseDay(day), 30));
  const shifts = data.shifts.filter(s => active.has(s.owner) && s.day >= day && s.day <= last)
    .map(s => s.volunteer && !active.has(s.volunteer) ? { ...s, volunteer: null } : s)
    .sort((a,b) => a.day.localeCompare(b.day) || slots.indexOf(a.slot) - slots.indexOf(b.slot));
  return { steps: data.steps[id] ?? {}, votes, shifts };
}
export function applyDemo(data: DemoPrograms, id: string, cmd: Command): DemoPrograms {
  switch (cmd.op) {
    case 'read': return data;
    case 'set':
    case 'clear': {
      const mine = { ...data.steps[id] };
      if (cmd.op === 'clear') delete mine[cmd.key];
      else mine[cmd.key] = cmd.value;
      return { ...data, steps: { ...data.steps, [id]: mine } };
    }
    case 'answer':
    case 'endorse': {
      const group = data.votes[cmd.key] ?? {};
      const mine = group[id];
      if (cmd.op === 'answer' ? !!mine : !mine || Object.keys(group).length < 2) return data;
      const vote = cmd.op === 'answer' ? { answer: cmd.value } : { ...mine, endorse: cmd.value };
      return { ...data, votes: { ...data.votes, [cmd.key]: { ...group, [id]: vote } } };
    }
    default: {
      const sameTime = (s: Shift) => s.day === cmd.day && s.slot === cmd.slot;
      const match = (s: Shift) => sameTime(s) && s.owner === cmd.owner;
      const row = data.shifts.find(match);
      if ((cmd.op === 'request' || cmd.op === 'take') &&
          data.shifts.some(s => sameTime(s) && (s.owner === id || s.volunteer === id))) return data;
      if (cmd.op === 'request' && !row && cmd.owner === id)
        return { ...data, shifts: [...data.shifts, { owner: id, day: cmd.day, slot: cmd.slot, task: cmd.task }] };
      if (!row || row.task !== cmd.task) return data;
      if (cmd.op === 'cancel' && cmd.owner === id) return { ...data, shifts: data.shifts.filter(s => !match(s)) };
      if (cmd.owner === id || !(cmd.op === 'release' ? row.volunteer === id :
        cmd.op === 'take' && !row.volunteer)) return data;
      return { ...data, shifts: data.shifts.map(s => match(s) ? { ...s, volunteer: cmd.op === 'take' ? id : null } : s) };
    }
  }
}
