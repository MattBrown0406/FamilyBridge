import AsyncStorage from '@react-native-async-storage/async-storage';
import type { RealtimeChannel } from '@supabase/supabase-js';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AppState } from 'react-native';
import { seedPractice } from '@/data/proSeed';
import { friendlyError } from '@/lib/errors';
import { uid } from '@/lib/id';
import { notifyFamily } from '@/lib/notify';
import { setClockOffset } from '@/lib/serverClock';
import { supabase } from '@/lib/supabase';
import { useFamily } from '@/store/FamilyStore';
import { findMyStaff, loadPractice, pushProDiff, subscribePractice } from '@/store/proSync';
import type { ProAssistantMessage, ProCase, ProState, Staff } from '@/types';

const DEMO_KEY = 'familybridge:proDemo:v1';
const localKey = (u: string) => `familybridge:proLocal:${u}`;
/** A staff request as the server has it after approve_staff: active when approved, gone when declined. */
const withApproval = (p: ProState, staffId: string, approve: boolean): ProState => ({
  ...p,
  staff: approve ? p.staff.map((s) => (s.id === staffId ? { ...s, status: 'active' } : s)) : p.staff.filter((s) => s.id !== staffId),
});

/**
 * Puts edits made while a read was running onto that read, row by row, so the read can be shown without hiding them.
 *
 * An edit is replayed as what it changed (its before and after copies), never by running its function again: edit
 * functions make new ids and times, so a second run would show rows the server doesn't have.
 *  - A list whose items all have an id (a case: its family id) changes row by row: a row the edit added is put in
 *    (or replaces the read's row with that id), a row it removed is taken out, a row it changed is merged field by
 *    field, so what the read has new in that row (a family's new message in a case) stays.
 *  - An object is merged key by key; anything else the edit changed is taken from the edit.
 * Only what the edit changed is touched: everything else stays as the read has it. Replaying the same edit twice gives
 * the same result, so an edit the read already has is harmless.
 */

type Keyed = { id?: unknown; link?: { familyId?: unknown } };
const keyOf = (x: unknown): string | null => {
  if (!x || typeof x !== 'object') return null;
  const k = x as Keyed;
  if (typeof k.id === 'string') return k.id;
  if (k.link && typeof k.link.familyId === 'string') return k.link.familyId;
  return null;
};
const isObject = (x: unknown): x is Record<string, unknown> => !!x && typeof x === 'object' && !Array.isArray(x);
const keyedList = (a: unknown[]) => a.every((x) => keyOf(x) !== null);

function replayList(base: unknown[], before: unknown[], after: unknown[]): unknown[] {
  const was = new Map(before.map((x) => [keyOf(x)!, x]));
  const now = new Map(after.map((x) => [keyOf(x)!, x]));
  let out = base.filter((x) => !(was.has(keyOf(x)!) && !now.has(keyOf(x)!)));
  out = out.map((x) => {
    const k = keyOf(x)!;
    const b = was.get(k);
    const a = now.get(k);
    if (a === undefined) return x;
    if (b === undefined) return a; // added by the edit, and the read has it too: the edit's copy
    return replayValue(x, b, a);
  });
  const inBase = new Set(out.map((x) => keyOf(x)!));
  // Rows the edit added that the read doesn't have: ahead of the rest when the edit put them first, else after them.
  const firstKept = after.findIndex((x) => was.has(keyOf(x)!));
  const head: unknown[] = [];
  const tail: unknown[] = [];
  after.forEach((x, i) => {
    const k = keyOf(x)!;
    if (was.has(k) || inBase.has(k)) return;
    (firstKept === -1 || i > firstKept ? tail : head).push(x);
  });
  return [...head, ...out, ...tail];
}

function replayValue(base: unknown, before: unknown, after: unknown): unknown {
  if (before === after) return base;
  if (Array.isArray(base) && Array.isArray(before) && Array.isArray(after) && keyedList(base) && keyedList(before) && keyedList(after)) {
    return replayList(base, before, after);
  }
  if (isObject(base) && isObject(before) && isObject(after)) {
    const out: Record<string, unknown> = { ...base };
    for (const k of new Set([...Object.keys(before), ...Object.keys(after)])) {
      if (before[k] === after[k]) continue;
      if (!(k in after)) delete out[k];
      else out[k] = replayValue(base[k], before[k], after[k]);
    }
    return out;
  }
  return after;
}

/** `read` with each edit (its before and after copies, oldest first) put on top, as described above. */
export function replayEdits<T>(read: T, edits: readonly { before: T; after: T }[]): T {
  return edits.reduce<T>((s, e) => replayValue(s, e.before, e.after) as T, read);
}

/** The most AI Assistant messages kept on the device per family (the newest). */
export const ASSISTANT_KEPT_PER_FAMILY = 50;

/**
 * The AI Assistant thread kept on the device, cut to what this practice may still see: only messages about a family
 * whose link with this practice is live (or that couldn't be read just now), asked in this practice (or before
 * practices were recorded on messages), and at most ASSISTANT_KEPT_PER_FAMILY of the newest per family. Answers quote a
 * family's records, so they don't outlive the link. Used only after a read of the caseload that worked.
 */
export function pruneAssistant(thread: unknown, orgId: string, families: ReadonlySet<string>): ProAssistantMessage[] {
  if (!Array.isArray(thread)) return [];
  const perFamily = new Map<string, number>();
  const kept: ProAssistantMessage[] = [];
  for (let i = thread.length - 1; i >= 0; i--) {
    const m = thread[i] as Partial<ProAssistantMessage> | null;
    if (!m || typeof m !== 'object' || typeof m.familyId !== 'string' || !families.has(m.familyId)) continue;
    if (m.orgId !== undefined && m.orgId !== orgId) continue;
    const n = perFamily.get(m.familyId) ?? 0;
    if (n >= ASSISTANT_KEPT_PER_FAMILY) continue;
    perFamily.set(m.familyId, n + 1);
    kept.push(m as ProAssistantMessage);
  }
  kept.reverse();
  return kept.length === thread.length ? (thread as ProAssistantMessage[]) : kept;
}

interface ProStore {
  pro: ProState | null;
  loading: boolean;
  error: string | null;
  /** What gave error: a save that failed (it was rolled back) or a read that failed (the screen may be old). */
  errorKind: ErrorKind | null;
  clearError: () => void;
  me: Staff | null;
  /**
   * Change the practice's state now and save it. Resolves once this save is settled: 'refused' when the server refused
   * it (and it was rolled back), else 'saved'. A screen keeping what was typed goes by this, not by when `error` renders.
   */
  update: (fn: (s: ProState) => ProState) => Promise<WriteOutcome>;
  /** A one-off read the person asked for (Retry, after a save): replaces a read already running, and can fail. */
  refresh: () => Promise<void>;
  /** For a screen that re-reads on a timer: never replaces a running read (reads again once it ends) and never fails.
   *  A timer must not call refresh(): on a caseload that reads slower than the timer, no read would ever finish. */
  poll: () => void;
  caseById: (familyId: string) => ProCase | undefined;
  staffName: (id?: string) => string;
  /** Record that this professional opened a family's file (the family can see this). */
  logView: (familyId: string, action: string) => void;
  approveStaff: (staffId: string, approve: boolean) => Promise<string | null>;
  resetDemo: () => void;
}

export type WriteOutcome = 'saved' | 'refused';
export type ErrorKind = 'save' | 'read';

const Ctx = createContext<ProStore | null>(null);

type LoadOptions = { background?: boolean; rollbackOf?: number; attempt?: number };

export function ProProvider({ children }: { children: ReactNode }) {
  const { mode, session } = useFamily();
  // Never render or persist one account's state under another account (or demo).
  return <ScopedProProvider key={`${mode}:${session?.user.id ?? ''}`}>{children}</ScopedProProvider>;
}

function ScopedProProvider({ children }: { children: ReactNode }) {
  const family = useFamily();
  const { mode, session, refresh: refreshAccount } = family;
  // Kept in a ref: `refresh` changes with every token refresh, which must not reload the practice.
  const reroute = useRef(refreshAccount);
  reroute.current = refreshAccount;
  const retryPushLocale = useRef(family.retryPushLocale);
  retryPushLocale.current = family.retryPushLocale;
  // Reload only when the signed-in person changes, not on every hourly token refresh.
  const userId = session?.user.id ?? null;
  const [pro, setPro] = useState<ProState | null>(null);
  const [loading, setLoading] = useState(false);
  // The warning on screen, and whether a read or a save gave it (the banner words them differently).
  const [fault, setFault] = useState<{ message: string; kind: ErrorKind } | null>(null);
  const error = fault?.message ?? null;
  // A failed read never relabels a save that failed and hasn't been read back since (see FamilyStore's setSyncError).
  const setError = (message: string | null, kind: ErrorKind = 'save') =>
    setFault((cur) => (message && kind === 'read' && cur?.kind === 'save' && unresolvedFailure.current ? cur : message ? { message, kind } : null));
  const ref = useRef<ProState | null>(null);
  const pending = useRef<Promise<unknown>>(Promise.resolve());
  const channel = useRef<RealtimeChannel | null>(null);
  // The practice that channel is for: a read that finds another one (removed from one, joined another) subscribes anew.
  const channelOrg = useRef<string | null>(null);
  // The assistant conversation this tab last stored (key and value): a write with nothing new is skipped, so a read
  // in an idle second web tab can't put its older conversation over the one the other tab just stored.
  const lastStored = useRef<string | null>(null);
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // Bumped by every local edit; a practice read that overlaps one is older than the screen and is not shown.
  const writeCount = useRef(0);
  const writesInFlight = useRef(0);
  // A save failed and the screen hasn't been read back from the server since: keep the warning up until it is.
  const unresolvedFailure = useRef(false);
  // The last read shown couldn't read some family (it shows an older copy or dropped out): keep saying so until one can.
  const familiesUnreadable = useRef(false);
  // The newest state known to match the server: the last read shown, moved on by each save made on top of it. A failed
  // save doesn't move it; a save that lands on top of a failed one can't move it either, so it is then stale (misses
  // that saved edit) until a read is shown again.
  const confirmed = useRef<ProState | null>(null);
  const confirmedStale = useRef(false);
  // Each edit's copies before and after it, by its number, kept until no read could still need it (see loadOnce).
  const editLog = useRef<{ write: number; before: ProState; after: ProState }[]>([]);
  // Saves the server refused (or that failed): a read that one overlapped is not shown with the edits put on top.
  const refusals = useRef(0);
  // A background read (live change, reconnect, foreground, minute poll) failed and none has worked since: the caseload
  // on screen may be old, so the warning stays up (a save that works doesn't take it down).
  const readFailing = useRef(false);
  // Each family's file as the server has it, moved on by each save that changed it on top of that copy.
  const confirmedCases = useRef(new Map<string, ProCase>());
  // The newest edit's state as on screen, moved along by approvals shown over it, so its undo still sees it unchanged.
  const lastEdit = useRef<ProState | null>(null);
  // Approvals the server has since the last read shown (staff id: approved): an undo to an older copy keeps them.
  const approvals = useRef(new Map<string, boolean>());
  // Families whose file a save the server rejected changed, since the last read shown.
  const rejectedFamilies = useRef(new Set<string>());
  // Of those, the ones a save that succeeded changed on top of a rejected one: no copy matches the server, so keep the
  // screen's (the saved edit stays visible; the rejected one stays until a read of that family works).
  const mixedFamilies = useRef(new Set<string>());

  const set = useCallback((p: ProState | null) => {
    ref.current = p;
    setPro(p);
  }, []);

  const active = useRef(true);
  const loadSequence = useRef(0);
  const stopRealtime = useCallback(() => {
    if (timer.current) clearTimeout(timer.current);
    timer.current = null;
    if (channel.current && supabase) void supabase.removeChannel(channel.current);
    channel.current = null;
    channelOrg.current = null;
  }, []);

  /**
   * A read that overlaps local edits waits for them to land and, when every one saved, is shown with those edits put
   * on top row by row (replayEdits): a read on a large caseload takes long enough that a professional may edit during
   * every one, and dropping each would never show what families did meanwhile. Edits are replayed from their before
   * and after copies, not by running their functions again (those make new ids and times).
   * background: a poll or live-change reload; one that overlaps an edit that didn't save, or edits still saving after
   * that wait, is dropped and read again later.
   * An explicit load (pull to refresh, after approving staff) in that case reads again, a few times.
   * rollbackOf: the read back after save number N failed; shown only while N is still the newest edit.
   * A family whose read fails keeps the copy on screen; while a failed save hasn't been read back, a family that a
   * rejected save changed keeps its last confirmed copy instead, so it never keeps an edit the server rejected (that
   * edit's, or an earlier overlapping one's), and the other families don't lose edits that did save. Each family's
   * confirmed copy moves on with the saves that changed it; one that a save changed on top of a rejected edit keeps the
   * screen's copy, so the saved edit isn't hidden.
   */
  const loadOnce = useCallback(async (opts: LoadOptions = {}): Promise<void> => {
    if (mode !== 'pro' || !supabase || !userId || !active.current) return;
    const request = ++loadSequence.current;
    const current = () => active.current && request === loadSequence.current;
    const writesBefore = writeCount.current;
    const busyBefore = writesInFlight.current > 0;
    // The saves still in flight are the newest ones: this read may or may not have them, so they are replayed too.
    const replayFrom = writesBefore - writesInFlight.current + 1;
    const refusalsBefore = refusals.current;
    // This read replaced any older one: edits that landed before it started are no read's to replay any more.
    editLog.current = editLog.current.filter((e) => e.write >= replayFrom);
    // The session before and after the membership read (see FamilyStore's confirmSession).
    const token = (r: { data: { session: { user: { id: string }; access_token?: string } | null }; error: unknown } | null) =>
      r && !r.error && r.data.session?.user.id === userId ? (r.data.session.access_token ?? '') : null;
    // An empty answer is trusted only if the client held this account's session, with the same token, before and
    // after the read (after a failed token refresh reads go out as anon and find no practice). Both this account's
    // with different tokens is a normal refresh in between: read once more. Otherwise it's a failed read: the caseload
    // stays, and the next poll or live change reads again.
    let m: Awaited<ReturnType<typeof findMyStaff>> = null;
    for (let tries = 0; ; tries++) {
      const before = await supabase.auth.getSession().catch(() => null);
      if (!current()) return;
      m = await findMyStaff(supabase, userId);
      if (!current()) return;
      if (m) break;
      const after = await supabase.auth.getSession().catch(() => null);
      if (!current()) return;
      const a = token(before);
      const b = token(after);
      if (a !== null && a === b) break;
      if (a === null || b === null || tries > 0) throw new Error('Network request failed: session not confirmed');
    }
    if (!m || m.status !== 'active') {
      set(null);
      stopRealtime();
      // No longer on the practice: the Assistant thread kept here (answers about its families) goes too.
      lastStored.current = null;
      void Promise.resolve().then(() => AsyncStorage.removeItem(localKey(userId))).catch(() => {});
      // Removed from the practice (or no longer active): let the app route this account again instead of leaving
      // it on pro screens that can never load.
      void reroute.current().catch(() => {});
      return;
    }
    const raw = await AsyncStorage.getItem(localKey(userId)).catch(() => null);
    if (!current()) return;
    const local = ref.current ? { assistant: ref.current.assistant } : raw ? JSON.parse(raw) : { assistant: [] };
    // Read from storage exactly as the persist effect would store it: storing it back after the read is skipped, so a
    // newly opened tab doesn't put it over a newer one another tab stores meanwhile.
    if (!ref.current && raw && raw === JSON.stringify({ assistant: local.assistant })) lastStored.current = `${localKey(userId)}\n${raw}`;
    let unreadable = false;
    let unreadableIds: string[] | null = [];
    let next: ProState;
    try {
      // A read that a newer one replaced, or that outlived sign-out, stops starting families.
      next = await loadPractice(supabase, m, userId, local, { prev: keepCopy(), onUnreadable: (ids) => { unreadable = true; unreadableIds = Array.isArray(ids) ? ids : null; }, isWanted: current });
    } catch (e) {
      if (!current()) return;
      throw e;
    }
    if (!current()) return;
    // The caseload was read: the Assistant thread keeps only this practice's live families (and those that couldn't be
    // read just now, whose link is still live). The persist effect stores what's shown.
    // (Not knowing which families couldn't be read, it keeps the thread as it is.)
    if (unreadableIds) next = { ...next, assistant: pruneAssistant(next.assistant, next.org.id, new Set([...next.cases.map((c) => c.link.familyId), ...unreadableIds])) };
    if (ref.current) {
      // The rollback read runs inside the write queue, so its own save counts as in flight.
      let overlapped = opts.rollbackOf !== undefined
        ? writeCount.current !== opts.rollbackOf
        : busyBefore || writesInFlight.current > 0 || writeCount.current !== writesBefore;
      if (overlapped && opts.rollbackOf === undefined) {
        // Let the edits land; if every one saved, show this read with them on top (they're on the server now).
        await pending.current.catch(() => {});
        if (!current()) return;
        if (writesInFlight.current === 0 && refusals.current === refusalsBefore) {
          next = replayEdits(next, editLog.current.filter((e) => e.write >= replayFrom));
          overlapped = false;
        }
      }
      if (overlapped) {
        const attempt = opts.attempt ?? 0;
        if (opts.background || opts.rollbackOf !== undefined || attempt >= 2) {
          reloadSoon.current(); // read again once the edits have landed
          return;
        }
        await pending.current.catch(() => {});
        if (!current()) return;
        return load({ attempt: attempt + 1 });
      }
    }
    set(next);
    confirmed.current = next;
    confirmedStale.current = false;
    approvals.current.clear();
    confirmedCases.current = new Map(next.cases.map((c) => [c.link.familyId, c]));
    rejectedFamilies.current.clear();
    mixedFamilies.current.clear();
    unresolvedFailure.current = false;
    // A family that couldn't be read keeps its last copy (or drops out): say so instead of looking current.
    familiesUnreadable.current = unreadable;
    readFailing.current = false;
    setError(unreadable ? friendlyError(null, 'pro:loadFailed') : null, 'read');
    if (channel.current && channelOrg.current !== m.orgId) stopRealtime();
    if (!channel.current) {
      let connected = false;
      channelOrg.current = m.orgId;
      channel.current = subscribePractice(supabase, m.orgId, () => reloadSoon.current(), (status) => {
        if (status !== 'SUBSCRIBED') return;
        // Connected (again): a language change that couldn't be saved with the push token goes now (as on the family side).
        void Promise.resolve().then(() => retryPushLocale.current?.()).catch(() => {});
        // The first SUBSCRIBED is the connection we just loaded for; a later one is a reconnect that may have missed changes.
        if (connected) reloadSoon.current();
        connected = true;
      });
    }
  }, [mode, userId, set, stopRealtime]);
  // Reads running now (a large caseload can take a while): the minute poll doesn't start another on top.
  const loadsRunning = useRef(0);
  // A live change came in while a read was running: read once more when it ends (instead of a read on top of it).
  const again = useRef(false);
  const load = useCallback(async (opts: LoadOptions = {}): Promise<void> => {
    loadsRunning.current++;
    try {
      await loadOnce(opts);
    } finally {
      loadsRunning.current--;
      if (loadsRunning.current === 0 && again.current) {
        again.current = false;
        reloadSoon.current();
      }
    }
  }, [loadOnce]);

  /** The copy loadPractice may keep for a family it can't read (see load). */
  function keepCopy(): ProState | null {
    const screen = ref.current;
    const base = confirmed.current;
    if (!unresolvedFailure.current || !screen || !base) return screen;
    const cases = screen.cases.flatMap((c) => {
      if (!rejectedFamilies.current.has(c.link.familyId) || mixedFamilies.current.has(c.link.familyId)) return [c];
      const kept = confirmedCases.current.get(c.link.familyId);
      return kept ? [kept] : [];
    });
    return { ...base, cases };
  }

  /** A background read: one that fails says so (the caseload on screen may be old) unless a newer read replaced it. */
  const backgroundLoad = useRef(async () => {});
  backgroundLoad.current = async () => {
    const reading = load({ background: true });
    const request = loadSequence.current;
    await reading.catch((e: unknown) => {
      if (!active.current || request !== loadSequence.current || (e instanceof Error && e.name === 'PracticeReadAbandoned')) return;
      readFailing.current = true;
      setError(friendlyError(e instanceof Error ? e.message : null, 'pro:loadFailed'), 'read');
    });
  };
  // One debounced background reload for live changes, reconnects and coming back to the app. With no caseload yet
  // (the first read failed) it reads too, so coming back to the app retries instead of waiting for the minute poll.
  const reloadSoon = useRef(() => {});
  reloadSoon.current = () => {
    if (!active.current) return;
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(async () => {
      await pending.current.catch(() => {});
      if (!active.current) return;
      // A read is running: one read starting now would replace it, and with changes coming faster than a caseload
      // reads, none would ever finish. Read again once it's done instead.
      if (loadsRunning.current > 0) {
        again.current = true;
        return;
      }
      // Recheck membership too: a staff-removal event must clear cached access.
      await backgroundLoad.current();
    }, 400);
  };

  useEffect(() => {
    let live = true;
    active.current = true;
    let poll: ReturnType<typeof setInterval> | undefined;
    if (mode === 'proDemo') {
      // Demo times are all this device's: no server clock correction from an account used before.
      setClockOffset(0);
      AsyncStorage.getItem(DEMO_KEY)
        .then((raw) => {
          const saved = raw ? (JSON.parse(raw) as ProState) : null;
          if (live) set(saved?.version === 1 ? saved : seedPractice());
        })
        .catch(() => live && set(seedPractice()));
    } else if (mode === 'pro') {
      setLoading(true);
      load()
        .catch((e) => live && setError(friendlyError(e instanceof Error ? e.message : null, 'pro:loadFailed'), 'read'))
        .finally(() => live && setLoading(false));
      // Family-side data (meetings, meds…) doesn't stream to the practice channel; refresh it every minute.
      // Like a live change, it waits for queued edits and is dropped if one lands while it reads.
      // A read still running (or still waiting for edits) when the next minute comes skips that minute.
      let polling = false;
      poll = setInterval(async () => {
        if (polling || loadsRunning.current > 0) return;
        polling = true;
        try {
          await pending.current.catch(() => {});
          if (active.current && loadsRunning.current === 0) await backgroundLoad.current();
        } finally {
          polling = false;
        }
      }, 60000);
    }
    // Back in the foreground: the minute poll and the socket were asleep, so catch up now.
    const foreground = mode === 'pro' ? AppState.addEventListener('change', (next) => next === 'active' && reloadSoon.current()) : null;
    return () => {
      live = false;
      active.current = false;
      loadSequence.current++;
      if (poll) clearInterval(poll);
      foreground?.remove();
      stopRealtime();
      lastStored.current = null;
    };
  }, [mode, load, set, stopRealtime]);

  useEffect(() => {
    if (!pro) return;
    if (mode === 'proDemo') AsyncStorage.setItem(DEMO_KEY, JSON.stringify(pro)).catch(() => {});
    if (mode === 'pro' && session) {
      const key = localKey(session.user.id);
      const value = JSON.stringify({ assistant: pro.assistant });
      if (lastStored.current === `${key}\n${value}`) return;
      lastStored.current = `${key}\n${value}`;
      AsyncStorage.setItem(key, value).catch(() => {});
    }
  }, [pro, mode, session]);

  const update = useCallback(
    (fn: (s: ProState) => ProState): Promise<WriteOutcome> => {
      const prev = ref.current;
      if (!prev || !active.current) return Promise.resolve('saved');
      const next = fn(prev);
      if (next === prev) return Promise.resolve('saved');
      set(next);
      lastEdit.current = next;
      const write = ++writeCount.current;
      if (mode !== 'pro' || !supabase) return Promise.resolve('saved');
      editLog.current.push({ write, before: prev, after: next });
      const sb = supabase;
      writesInFlight.current++;
      let outcome: WriteOutcome = 'saved';
      const run = pending.current.catch(() => {}).then(async () => {
        if (!active.current || !ref.current) return;
        try {
          const { errors, events } = await pushProDiff(sb, prev, next).catch((e: Error) => ({ errors: [e.message], events: [] }));
          if (!active.current) return;
          events.forEach((e) => notifyFamily(e.event, e.id));
          if (errors.length) {
            outcome = 'refused';
            refusals.current++;
            setError(friendlyError(errors[0]));
            unresolvedFailure.current = true;
            const before = new Map(prev.cases.map((c) => [c.link.familyId, c]));
            for (const c of next.cases) if (before.get(c.link.familyId) !== c) rejectedFamilies.current.add(c.link.familyId);
            // Undo what the server rejected, but only while this is the newest edit: a read now would also wipe
            // later edits that are still waiting to save (they reload once they land).
            if (writeCount.current === write) {
              await load({ rollbackOf: write }).catch(() => {});
              // The read back failed too (offline): don't leave the unsaved edit looking saved, or the next edit would
              // diff from it and never send it. Nothing was changed on top of it, so go back to the last confirmed copy
              // (the state before this edit, or before earlier overlapping saves that failed too). If a save landed on
              // top of a failed one, that copy misses it: undo only this edit. Either way the assistant chat is
              // local-only and stays as on screen, and staff approvals shown since stay too. Read again later.
              // Only while it is still the newest edit: one made during the read back saves (or is undone) on its own.
              // (An approval shown over this edit moves lastEdit along: it is still this edit on screen.)
              if (active.current && writeCount.current === write && ref.current === lastEdit.current) {
                const assistant = next.assistant;
                if (confirmed.current && !confirmedStale.current) {
                  confirmed.current = { ...confirmed.current, assistant };
                  set(confirmed.current);
                } else {
                  let undone: ProState = { ...prev, assistant };
                  for (const [id, approve] of approvals.current) undone = withApproval(undone, id, approve);
                  set(undone);
                }
              }
              reloadSoon.current();
            } else reloadSoon.current();
            // A successful rollback read does not mean the attempted save succeeded.
            if (active.current) setError(friendlyError(errors[0]));
          } else {
            if (confirmed.current === prev) confirmed.current = next;
            else confirmedStale.current = true;
            const before = new Map(prev.cases.map((c) => [c.link.familyId, c]));
            for (const c of next.cases) {
              const fid = c.link.familyId;
              if (before.get(fid) === c) continue;
              if (confirmedCases.current.get(fid) === before.get(fid)) confirmedCases.current.set(fid, c);
              else mixedFamilies.current.add(fid);
            }
            if (!unresolvedFailure.current) setError(familiesUnreadable.current || readFailing.current ? friendlyError(null, 'pro:loadFailed') : null, 'read');
          }
        } catch (e) {
          outcome = 'refused';
          refusals.current++;
          setError(friendlyError(e instanceof Error ? e.message : null));
        }
      }).finally(() => {
        writesInFlight.current--;
      });
      pending.current = run;
      return run.then(() => outcome, (): WriteOutcome => 'refused');
    },
    [mode, set, load],
  );

  const logView = useCallback(
    (familyId: string, action: string) => {
      const p = ref.current;
      if (!p) return;
      if (mode === 'pro' && supabase) {
        supabase.rpc('log_access', { p_family: familyId, p_org: p.org.id, p_action: action }).then(() => {}, () => {});
      } else if (mode === 'proDemo') {
        const recent = p.access.find((a) => a.familyId === familyId && a.action === action && Date.now() - new Date(a.at).getTime() < 30 * 60e3);
        if (!recent) set({ ...p, access: [{ id: uid(), familyId, orgId: p.org.id, staffId: p.meId, action, at: new Date().toISOString() }, ...p.access] });
      }
    },
    [mode, set],
  );

  const approveStaff = useCallback(
    async (staffId: string, approve: boolean) => {
      const applied = (p: ProState) => withApproval(p, staffId, approve);
      if (mode === 'proDemo') {
        const p = ref.current;
        if (p) set(applied(p));
        return null;
      }
      if (!supabase) return friendlyError('offline');
      const { error: e } = await supabase.rpc('approve_staff', { p_staff: staffId, p_approve: approve });
      if (e) return friendlyError(e.message);
      // The server has the change: show it as done now, so the request isn't offered again even if this read is
      // replaced by another one that fails. In the confirmed copy too, so a failed save's undo keeps it: the same object
      // when it was the one on screen, so later saves still move it along. A good read replaces both. A read that
      // fails is no error of the approval: read again later.
      const p = ref.current;
      if (p) {
        const shown = applied(p);
        set(shown);
        if (confirmed.current === p) confirmed.current = shown;
        else if (confirmed.current) confirmed.current = applied(confirmed.current);
        if (lastEdit.current === p) lastEdit.current = shown;
        approvals.current.set(staffId, approve);
      }
      await load().catch(() => reloadSoon.current());
      return null;
    },
    [mode, set, load],
  );

  // Stable, so a screen's interval keyed on it survives every update (the value below changes with each one).
  const poll = useCallback(() => reloadSoon.current(), []);

  const value = useMemo<ProStore>(() => {
    const byFamily = new Map((pro?.cases ?? []).map((c) => [c.link.familyId, c]));
    const byStaff = new Map((pro?.staff ?? []).map((s) => [s.id, s]));
    return {
      pro,
      loading,
      error,
      errorKind: fault?.kind ?? null,
      clearError: () => setError(null),
      me: pro ? byStaff.get(pro.meId) ?? null : null,
      update,
      refresh: () => load(),
      poll,
      caseById: (id) => byFamily.get(id),
      staffName: (id) => (id ? byStaff.get(id)?.name ?? '' : ''),
      logView,
      approveStaff,
      resetDemo: () => set(seedPractice()),
    };
  }, [pro, loading, fault, update, load, poll, logView, approveStaff, set]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function usePro(): ProStore {
  const v = useContext(Ctx);
  if (!v) throw new Error('usePro must be used inside ProProvider');
  return v;
}
