import AsyncStorage from '@react-native-async-storage/async-storage';
import type { RealtimeChannel } from '@supabase/supabase-js';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AppState } from 'react-native';
import { seedPractice } from '@/data/proSeed';
import { friendlyError } from '@/lib/errors';
import { demoIsStale } from '@/lib/demoAge';
import { uid } from '@/lib/id';
import { notifyFamily } from '@/lib/notify';
import { setClockOffset } from '@/lib/serverClock';
import { supabase } from '@/lib/supabase';
import { useFamily } from '@/store/FamilyStore';
import { familiesToRead, findMyStaff, loadPractice, loadProFamily, pollBatch, pushProDiff, subscribePractice } from '@/store/proSync';
import type { ProCase, ProState, Staff } from '@/types';

const DEMO_KEY = 'familybridge:proDemo:v1';
const localKey = (u: string) => `familybridge:proLocal:${u}`;
/**
 * A saved Professional demo the screens can show. One saved by a build from before Together and family safety says
 * version 1 too, but its families have none of those lists and the file screens throw on them: it starts fresh.
 */
export const usableProDemo = (saved: ProState | null): saved is ProState =>
  saved?.version === 1 && Array.isArray(saved.cases) && Array.isArray(saved.staff) && Array.isArray(saved.tasks) && Array.isArray(saved.messages)
  && saved.cases.every((c) => Array.isArray(c?.family?.drugTests) && Array.isArray(c.family.pacts) && Array.isArray(c.family.signatures) && Array.isArray(c.family.trustSteps) && Array.isArray(c.family.asks) && Array.isArray(c.family.naloxoneKits) && Array.isArray(c.family.locationCheckins) && Array.isArray(c.family.documents));
/** A staff request as the server has it after approve_staff: active when approved, gone when declined. */
const withApproval = (p: ProState, staffId: string, approve: boolean): ProState => ({
  ...p,
  staff: approve ? p.staff.map((s) => (s.id === staffId ? { ...s, status: 'active' } : s)) : p.staff.filter((s) => s.id !== staffId),
});

interface ProStore {
  pro: ProState | null;
  loading: boolean;
  error: string | null;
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
   *  A timer must not call refresh(): on a caseload that reads slower than the timer, no read would ever finish.
   *  With a family (its file is open): only that family's read, not the practice's. */
  poll: (familyId?: string) => void;
  caseById: (familyId: string) => ProCase | undefined;
  staffName: (id?: string) => string;
  /** Record that this professional opened a family's file (the family can see this). */
  logView: (familyId: string, action: string) => void;
  approveStaff: (staffId: string, approve: boolean) => Promise<string | null>;
  resetDemo: () => void;
}

export type WriteOutcome = 'saved' | 'refused';

const Ctx = createContext<ProStore | null>(null);

/**
 * Which families a practice load re-reads, besides any that must be (see mustRead). Its own rows and links always are.
 * all: the first read, when nothing is on screen. rolling: a poll or coming back, the ones that waited longest.
 * named: none besides; for a live change or a button that changed links or practice rows, not a family's own data.
 */
type FamilyScope = 'all' | 'rolling' | 'named';
type LoadOptions = { background?: boolean; rollbackOf?: number; attempt?: number; scope?: FamilyScope };

export function ProProvider({ children }: { children: ReactNode }) {
  const { mode, session } = useFamily();
  // Never render or persist one account's state under another account (or demo).
  return <ScopedProProvider key={`${mode}:${session?.user.id ?? ''}`}>{children}</ScopedProProvider>;
}

function ScopedProProvider({ children }: { children: ReactNode }) {
  const { mode, session, refresh: refreshAccount } = useFamily();
  // Kept in a ref: `refresh` changes with every token refresh, which must not reload the practice.
  const reroute = useRef(refreshAccount);
  reroute.current = refreshAccount;
  // Reload only when the signed-in person changes, not on every hourly token refresh.
  const userId = session?.user.id ?? null;
  const [pro, setPro] = useState<ProState | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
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
  // How recently each family was read into what is on screen (reads are numbered, not timed: a phone's clock can jump);
  // a poll takes the ones that waited longest.
  const familyReadAt = useRef(new Map<string, number>());
  const readNumber = useRef(0);
  // Families a live change named, until a read of them is shown.
  const namedFamilies = useRef(new Set<string>());
  // Families the last read shown couldn't read: every read tries them again until one can.
  const unreadableFamilies = useRef(new Set<string>());
  // Families being read on their own right now (see readOneFamily).
  const familiesReading = useRef(new Set<string>());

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
   * background: a poll or live-change reload; one that overlaps a local edit is dropped and read again later.
   * An explicit load (pull to refresh, after approving staff) waits for the edits to land and reads again, a few times.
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
    let failedFamilies: string[] = [];
    let readFamilies: string[] = [];
    let next: ProState;
    const readStarted = ++readNumber.current;
    const scope = opts.scope ?? 'all';
    // The names this read answers: one that comes in while it runs stays for the next.
    const named = [...namedFamilies.current];
    try {
      // A read that a newer one replaced, or that outlived sign-out, stops starting families.
      next = await loadPractice(supabase, m, userId, local, {
        prev: keepCopy(),
        onUnreadable: (ids) => { unreadable = true; failedFamilies = ids; },
        isWanted: current,
        onFamiliesRead: (ids) => { readFamilies = ids; },
        // A family a rejected save changed, or one that couldn't be read last time, is never left at its copy.
        pickFamilies: scope === 'all' ? undefined : (ids) => familiesToRead(ids, new Set([...named, ...unreadableFamilies.current, ...rejectedFamilies.current, ...mixedFamilies.current]), familyReadAt.current, scope === 'rolling' ? pollBatch(ids.length) : 0),
      });
    } catch (e) {
      if (!current()) return;
      throw e;
    }
    if (!current()) return;
    if (ref.current) {
      // The rollback read runs inside the write queue, so its own save counts as in flight.
      const overlapped = opts.rollbackOf !== undefined
        ? writeCount.current !== opts.rollbackOf
        : busyBefore || writesInFlight.current > 0 || writeCount.current !== writesBefore;
      if (overlapped) {
        const attempt = opts.attempt ?? 0;
        if (opts.background || opts.rollbackOf !== undefined || attempt >= 2) {
          reloadSoon.current(); // read again once the edits have landed
          return;
        }
        await pending.current.catch(() => {});
        if (!current()) return;
        return load({ attempt: attempt + 1, scope });
      }
    }
    set(next);
    for (const id of readFamilies) familyReadAt.current.set(id, readStarted);
    for (const id of named) namedFamilies.current.delete(id);
    unreadableFamilies.current = new Set(failedFamilies);
    confirmed.current = next;
    confirmedStale.current = false;
    approvals.current.clear();
    confirmedCases.current = new Map(next.cases.map((c) => [c.link.familyId, c]));
    rejectedFamilies.current.clear();
    mixedFamilies.current.clear();
    unresolvedFailure.current = false;
    // A family that couldn't be read keeps its last copy (or drops out): say so instead of looking current.
    familiesUnreadable.current = unreadable;
    setError(unreadable ? friendlyError(null, 'pro:loadFailed') : null);
    if (channel.current && channelOrg.current !== m.orgId) stopRealtime();
    if (!channel.current) {
      let connected = false;
      channelOrg.current = m.orgId;
      channel.current = subscribePractice(supabase, m.orgId, (familyId) => reloadSoon.current(familyId), (status) => {
        if (status !== 'SUBSCRIBED') return;
        // The first SUBSCRIBED is the connection we just loaded for; a later one is a reconnect that may have missed changes.
        if (connected) reloadSoon.current(undefined, 'rolling');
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

  // One debounced background reload for live changes, reconnects and coming back to the app. A family a change names
  // is read with it; 'rolling' (a reconnect, coming back) also takes the families that waited longest.
  const reloadSoon = useRef<(familyId?: string, scope?: 'rolling') => void>(() => {});
  const reloadRolling = useRef(false);
  reloadSoon.current = (familyId, scope) => {
    if (!active.current) return;
    if (familyId) namedFamilies.current.add(familyId);
    if (scope) reloadRolling.current = true;
    if (timer.current) clearTimeout(timer.current);
    timer.current = setTimeout(async () => {
      await pending.current.catch(() => {});
      if (!active.current || !ref.current) return;
      // A read is running: one read starting now would replace it, and with changes coming faster than a caseload
      // reads, none would ever finish. Read again once it's done instead.
      if (loadsRunning.current > 0) {
        again.current = true;
        return;
      }
      const rolling = reloadRolling.current;
      reloadRolling.current = false;
      // Recheck membership too: a staff-removal event must clear cached access.
      await load({ background: true, scope: rolling ? 'rolling' : 'named' }).catch(() => {});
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
          if (live) set(usableProDemo(saved) && !demoIsStale([...saved.messages.map((m) => m.at), ...saved.cases.flatMap((c) => (c.family.chat ?? []).map((m) => m.at))]) ? saved : seedPractice());
        })
        .catch(() => live && set(seedPractice()));
    } else if (mode === 'pro') {
      setLoading(true);
      load()
        .catch((e) => live && setError(friendlyError(e instanceof Error ? e.message : null, 'pro:loadFailed')))
        .finally(() => live && setLoading(false));
      // Family-side data (meetings, meds…) doesn't stream to the practice channel; refresh it every minute, a share of
      // the caseload at a time. Like a live change, it waits for queued edits and is dropped if one lands while it reads.
      // A read still running (or still waiting for edits) when the next minute comes skips that minute.
      let polling = false;
      poll = setInterval(async () => {
        if (polling || loadsRunning.current > 0) return;
        polling = true;
        try {
          await pending.current.catch(() => {});
          if (active.current && loadsRunning.current === 0) await load({ background: true, scope: 'rolling' }).catch(() => {});
        } finally {
          polling = false;
        }
      }, 60000);
    }
    // Back in the foreground: the minute poll and the socket were asleep, so catch up now.
    const foreground = mode === 'pro' ? AppState.addEventListener('change', (next) => next === 'active' && reloadSoon.current(undefined, 'rolling')) : null;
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
            setError(friendlyError(errors[0]));
            unresolvedFailure.current = true;
            const before = new Map(prev.cases.map((c) => [c.link.familyId, c]));
            for (const c of next.cases) if (before.get(c.link.familyId) !== c) rejectedFamilies.current.add(c.link.familyId);
            // Undo what the server rejected, but only while this is the newest edit: a read now would also wipe
            // later edits that are still waiting to save (they reload once they land).
            if (writeCount.current === write) {
              await load({ rollbackOf: write, scope: 'named' }).catch(() => {});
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
            if (!unresolvedFailure.current) setError(familiesUnreadable.current ? friendlyError(null, 'pro:loadFailed') : null);
          }
        } catch (e) {
          outcome = 'refused';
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
      await load({ scope: 'named' }).catch(() => reloadSoon.current());
      return null;
    },
    [mode, set, load],
  );

  /**
   * A file that's open, on its own timer: this family's read and nothing else, so a timer every 20 s doesn't re-read the
   * practice. Stands aside for anything that could make its answer out of date (it's a timer: the next tick reads again):
   * a read or save running or started meanwhile, or a failed save not yet read back, which a practice read then settles.
   */
  const readOneFamily = useRef<(familyId: string) => Promise<void>>(async () => {});
  readOneFamily.current = async (familyId) => {
    if (mode !== 'pro' || !supabase || !userId || !active.current || familiesReading.current.has(familyId)) return;
    if (loadsRunning.current > 0 || writesInFlight.current > 0 || unresolvedFailure.current) {
      reloadSoon.current(familyId);
      return;
    }
    const readBefore = loadSequence.current;
    const writesBefore = writeCount.current;
    const readStarted = ++readNumber.current;
    // Read as the caseload read it: a family the practice's plan covers comes with its release answers.
    const licensed = !!ref.current?.cases.find((c) => c.link.familyId === familyId)?.link.licensed;
    familiesReading.current.add(familyId);
    try {
      const family = await loadProFamily(supabase, familyId, userId, { licensed });
      if (!active.current || loadSequence.current !== readBefore || writeCount.current !== writesBefore || writesInFlight.current > 0 || unresolvedFailure.current) return;
      // The server refused it: a practice read rechecks the link, and drops the family if that's over.
      if (!family) {
        reloadSoon.current(familyId);
        return;
      }
      const screen = ref.current;
      const before = screen?.cases.find((c) => c.link.familyId === familyId);
      if (!screen || !before) return;
      const updated: ProCase = { ...before, family };
      const shown: ProState = { ...screen, cases: screen.cases.map((c) => (c === before ? updated : c)) };
      set(shown);
      // The screen and what is known to match the server stay the same object where they were (see approveStaff).
      if (confirmed.current === screen) confirmed.current = shown;
      if (lastEdit.current === screen) lastEdit.current = shown;
      confirmedCases.current.set(familyId, updated);
      familyReadAt.current.set(familyId, readStarted);
    } catch {
      /* the next tick tries again */
    } finally {
      familiesReading.current.delete(familyId);
    }
  };

  // Stable, so a screen's interval keyed on it survives every update (the value below changes with each one).
  const poll = useCallback((familyId?: string) => {
    if (familyId) void readOneFamily.current(familyId);
    else reloadSoon.current(undefined, 'rolling');
  }, []);

  const value = useMemo<ProStore>(() => {
    const byFamily = new Map((pro?.cases ?? []).map((c) => [c.link.familyId, c]));
    const byStaff = new Map((pro?.staff ?? []).map((s) => [s.id, s]));
    return {
      pro,
      loading,
      error,
      clearError: () => setError(null),
      me: pro ? byStaff.get(pro.meId) ?? null : null,
      update,
      // After a save or a button that changed the practice's own rows or links (a family's own data isn't among them):
      // those, and any family whose link changed, not the whole caseload.
      refresh: () => load({ scope: 'named' }),
      poll,
      caseById: (id) => byFamily.get(id),
      staffName: (id) => (id ? byStaff.get(id)?.name ?? '' : ''),
      logView,
      approveStaff,
      resetDemo: () => set(seedPractice()),
    };
  }, [pro, loading, error, update, load, poll, logView, approveStaff, set]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function usePro(): ProStore {
  const v = useContext(Ctx);
  if (!v) throw new Error('usePro must be used inside ProProvider');
  return v;
}
