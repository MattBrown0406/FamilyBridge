import { addDays, dayKey, parseDay } from './dayKeys';
import type { OrgKind } from '@/types';

export const phases = ['prep', 'home', 'month', 'two', 'three'] as const;
export type Phase = (typeof phases)[number];
export const offsets = [-7, 0, 30, 60, 90];
export const stageDates = (day: string) =>
  phases.map((step, i) => ({
    step,
    date: dayKey(addDays(parseDay(day), offsets[i])),
  }));
export const primaryEligible = (kind: OrgKind) => kind === 'treatment_center' || kind === 'outpatient';

export function meetingProvider(value: string) {
  if (value.length > 2048 || /[\s\\]/.test(value)) return null;
  const host = /^https:\/\/([a-z0-9.-]+)\/.+$/i.exec(value)?.[1].toLowerCase();
  if (!host) return null;
  if (/^([a-z0-9-]+\.)*(zoom\.us|zoom\.com|zoomgov\.com)$/.test(host)) return 'Zoom';
  if (host === 'meet.google.com') return 'Google Meet';
  if (['teams.microsoft.com', 'teams.live.com', 'teams.cloud.microsoft'].includes(host)) return 'Microsoft Teams';
  return null;
}

export type Audience = 'family' | 'current' | 'alumni' | 'both';
export type Kind = 'meeting' | 'workshop' | 'lesson';
export type Item = {
  id: string;
  kind: Kind;
  title: string;
  body: string;
  audience: Audience;
  exercise?: string;
  poll?: string;
  at?: string;
  url?: string;
  video?: string;
  vote?: number;
  votes?: number[];
  responses?: number;
  going?: boolean;
  done?: boolean;
};
export type Pulse = { agreement: number; consistency: number; wellbeing?: number | null };
export type Enrollment = {
  primary?: boolean;
  site?: string;
  discharge?: string;
  guidance?: string;
  share?: boolean;
  milestones?: Partial<Record<Phase, string>>;
  follow?: boolean;
  offered?: boolean;
  accepted?: boolean;
  alumni?: boolean;
  reporting?: boolean;
  pulse?: Pulse;
};
export type Contact = {
  id: string;
  name: string;
  live: boolean;
  site: string;
  follow?: boolean;
  alumni?: boolean;
  primary?: boolean;
};
export type Host = { id: string; name: string; enabled: boolean; mine: boolean };
export type Slot = { id: string; at: string; host: string; url?: string; booked: boolean; family?: string };
export type Snapshot = {
  owner: boolean;
  hosts: Host[];
  slots: Slot[];
  name: string;
  academy: boolean;
  paid: boolean;
  eligible: boolean;
  manager: boolean;
  live: boolean;
  used?: number;
  limit?: number;
  roster: Contact[];
  enrollment: Enrollment;
  items: Item[];
};
export type Action =
  | { op: 'read' | 'leave' }
  | { op: 'offer' | 'accept' }
  | { op: 'host'; host: string; on: boolean }
  | { op: 'slot'; host: string; id: string; at: string; url: string }
  | { op: 'book' | 'cancelSlot'; id: string }
  | { op: 'primary' | 'share' | 'reporting' | 'follow'; on: boolean }
  | { op: 'step'; step: Phase; on: boolean }
  | { op: 'site'; site: string }
  | { op: 'discharge'; day: string; guidance: string }
  | ({ op: 'pulse' } & Pulse)
  | ({ op: 'publish' } & Item)
  | { op: 'archive' | 'complete'; id: string }
  | { op: 'vote'; id: string; vote: number }
  | { op: 'rsvp'; id: string; on: boolean };

export const measures = [
  'engaged',
  'agreement',
  'consistency',
  'wellbeing',
  'day30',
  'day60',
  'day90',
  'finished',
] as const;
export type Measure = (typeof measures)[number];
export type Results = Record<string, { n: number; value: number }>;
export function showMetric(r: Results, metric: Measure, group: 'practice' | 'peers') {
  const cell = r[group + '_' + metric];
  if (!cell || cell.n < (group === 'practice' ? 10 : 30)) return '—';
  const unit = ['agreement', 'consistency', 'wellbeing'].includes(metric) ? '/5' : '%';
  return cell.value + unit + ' (n=' + cell.n + ')';
}

// Demo actions stay in the sample screen and never reach a practice.
export function demoAction(s: Snapshot, cmd: Action): Snapshot {
  const e = { ...s.enrollment };
  const items = s.items.map((i) => ({ ...i }));
  switch (cmd.op) {
    case 'primary':
      e.primary = cmd.on;
      if (!cmd.on) {
        delete e.discharge;
        delete e.milestones;
        e.share = false;
      }
      break;
    case 'share':
      e.share = cmd.on;
      break;
    case 'follow':
      e.follow = cmd.on;
      break;
    case 'reporting':
      e.reporting = cmd.on;
      if (!cmd.on) delete e.pulse;
      break;
    case 'pulse':
      e.pulse = cmd;
      break;
    case 'site':
      e.site = cmd.site;
      break;
    case 'discharge':
      e.discharge = cmd.day;
      e.guidance = cmd.guidance;
      break;
    case 'step':
      e.milestones = { ...e.milestones, [cmd.step]: cmd.on ? new Date().toISOString() : undefined };
      break;
    case 'offer':
      e.offered = true;
      break;
    case 'host':
      return { ...s, hosts: s.hosts.map((h) => (h.id === cmd.host ? { ...h, enabled: cmd.on } : h)) };
    case 'slot':
      return {
        ...s,
        slots: [...s.slots, { ...cmd, host: s.hosts.find((h) => h.id === cmd.host)!.name, booked: false }],
      };
    case 'book':
      return { ...s, slots: s.slots.map((x) => (x.id === cmd.id ? { ...x, booked: true } : x)) };
    case 'cancelSlot':
      return { ...s, slots: s.slots.filter((x) => x.id !== cmd.id) };
    case 'accept':
      e.accepted = true;
      break;
    case 'leave':
      e.accepted = false;
      e.offered = false;
      e.alumni = false;
      break;
    case 'publish':
      items.unshift(cmd);
      break;
    case 'archive':
      return { ...s, items: items.filter((i) => i.id !== cmd.id) };
    case 'complete':
    case 'vote':
    case 'rsvp': {
      const i = items.find((item) => item.id === cmd.id);
      if (i && cmd.op === 'complete') i.done = true;
      if (i && cmd.op === 'rsvp') i.going = cmd.on;
      if (i && cmd.op === 'vote' && !i.vote) i.vote = cmd.vote;
    }
  }
  return { ...s, items, enrollment: e };
}
