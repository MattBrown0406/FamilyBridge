import type { Ask, AskKind, ConversationLog, LovedOneMood, WarningObservation } from '@/types';

/**
 * Patterns across the family (Matt, November 20): plain arithmetic on what the helpers already log, like What Changed
 * Lately, no AI and nothing from the loved one. So a family whose loved one never opens FamilyBridge still sees:
 * being asked around a "no", the same sign noticed by several of them, help being brought up, and which kind of talk
 * tends to go calmly. Helpers only.
 */

const DAY = 864e5;
/** Being asked again for the same thing, by someone else, this soon after a "no". */
export const ASK_AROUND_DAYS = 3;
const ASK_LOOKBACK_DAYS = 30;
const SIGN_DAYS = 7;
const HELP_DAYS = 14;
const TALK_DAYS = 60;
/** Each kind of talk compared needs this many notes, and the calm share must differ by at least this much. */
const MIN_TALKS = 2;
const MIN_GAP = 0.5;

const ASKS_THAT_MATTER: AskKind[] = ['money', 'housing', 'ride', 'bills', 'legal'];
const CALM: LovedOneMood[] = ['calm', 'receptive', 'remorseful'];

export type FamilyPattern =
  | { kind: 'askedAround'; askKind: AskKind; firstId: string; secondId: string; hours: number; at: string; times: number }
  | { kind: 'sharedSign'; sign: string; memberIds: string[] }
  | { kind: 'helpMentioned'; times: number; lastDay: string }
  | { kind: 'calmerBy'; by: 'channel' | 'weekend'; best: string; bestCalm: number; bestOf: number; worst: string; worstCalm: number; worstOf: number };

const ms = (iso: string) => Date.parse(iso);
/** Noon on a YYYY-MM-DD day, so time zones never move it to the day before. */
const dayMs = (day: string) => Date.parse(`${day}T12:00:00Z`);

export function familyPatterns(
  input: { asks?: Ask[]; observations?: WarningObservation[]; conversations?: ConversationLog[]; helperIds: string[] },
  now = Date.now(),
): FamilyPattern[] {
  const out: FamilyPattern[] = [];
  const helpers = new Set(input.helperIds);

  // 1. Asked around a "no": a helper held the line, and within three days someone else was asked for the same thing.
  const asks = (input.asks ?? [])
    .filter((a) => ASKS_THAT_MATTER.includes(a.kind) && helpers.has(a.memberId) && now - ms(a.createdAt) <= ASK_LOOKBACK_DAYS * DAY && ms(a.createdAt) <= now + 60_000)
    .sort((a, b) => ms(a.createdAt) - ms(b.createdAt));
  const around: { no: Ask; next: Ask }[] = [];
  for (const no of asks) {
    if (no.response !== 'holding') continue;
    const next = asks.find((b) => b.kind === no.kind && b.memberId !== no.memberId && ms(b.createdAt) > ms(no.createdAt) && ms(b.createdAt) - ms(no.createdAt) <= ASK_AROUND_DAYS * DAY);
    // Each later ask counts once, against the "no" just before it.
    if (next && !around.some((x) => x.next.id === next.id)) around.push({ no, next });
  }
  if (around.length) {
    const last = around[around.length - 1];
    // "That's happened N times" counts this kind of ask only, as the sentence names it.
    const times = around.filter((x) => x.no.kind === last.no.kind).length;
    out.push({ kind: 'askedAround', askKind: last.no.kind, firstId: last.no.memberId, secondId: last.next.memberId, hours: Math.max(1, Math.round((ms(last.next.createdAt) - ms(last.no.createdAt)) / 36e5)), at: last.next.createdAt, times });
  }

  // 2. The same sign, noticed by two or more helpers this week (not the person's own check-in notes).
  const bySign = new Map<string, Set<string>>();
  for (const o of input.observations ?? []) {
    if (o.selfReport || !helpers.has(o.memberId) || now - ms(o.createdAt) > SIGN_DAYS * DAY) continue;
    const key = o.sign.trim().toLowerCase();
    if (!key) continue;
    bySign.set(key, (bySign.get(key) ?? new Set()).add(o.memberId));
  }
  const shared = [...bySign.entries()].filter(([, who]) => who.size >= 2).sort((a, b) => b[1].size - a[1].size);
  for (const [key, who] of shared.slice(0, 2)) {
    const shown = (input.observations ?? []).find((o) => o.sign.trim().toLowerCase() === key)!.sign.trim();
    out.push({ kind: 'sharedSign', sign: shown, memberIds: [...who] });
  }

  const talks = (input.conversations ?? []).filter((c) => helpers.has(c.memberId));
  // 3. Help brought up in a talk lately: an opening worth noticing.
  const help = talks.filter((c) => c.helpMentioned && now - dayMs(c.day) <= HELP_DAYS * DAY).sort((a, b) => b.day.localeCompare(a.day));
  if (help.length) out.push({ kind: 'helpMentioned', times: help.length, lastDay: help[0].day });

  // 4. Which kind of talk tends to go calmly: by how (in person, phone, text) or weekend against weekday. Only the moods
  // people chose themselves: a Live Coaching note's mood comes from the AI (and the same talk may also have a debrief).
  const recent = talks.filter((c) => c.source !== 'live_coach' && now - dayMs(c.day) <= TALK_DAYS * DAY);
  const compare = (by: 'channel' | 'weekend', group: (c: ConversationLog) => string) => {
    const groups = new Map<string, { calm: number; of: number }>();
    for (const c of recent) {
      const g = groups.get(group(c)) ?? { calm: 0, of: 0 };
      g.of++;
      if (CALM.includes(c.theirMood)) g.calm++;
      groups.set(group(c), g);
    }
    const enough = [...groups.entries()].filter(([, g]) => g.of >= MIN_TALKS).map(([k, g]) => ({ k, ...g, rate: g.calm / g.of }));
    if (enough.length < 2) return null;
    enough.sort((a, b) => b.rate - a.rate || b.of - a.of);
    const best = enough[0];
    const worst = enough[enough.length - 1];
    if (best.rate - worst.rate < MIN_GAP) return null;
    return { kind: 'calmerBy' as const, by, best: best.k, bestCalm: best.calm, bestOf: best.of, worst: worst.k, worstCalm: worst.calm, worstOf: worst.of };
  };
  const byChannel = compare('channel', (c) => c.channel);
  const byWeekend = compare('weekend', (c) => ([0, 6].includes(new Date(dayMs(c.day)).getUTCDay()) ? 'weekend' : 'weekday'));
  if (byChannel) out.push(byChannel);
  if (byWeekend) out.push(byWeekend);
  return out;
}
