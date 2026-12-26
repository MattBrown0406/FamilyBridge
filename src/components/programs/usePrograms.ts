import { useFocusEffect } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import { AppState } from 'react-native';
import { applyDemo, demoSnapshot, emptyDemo, type Command, type Programs } from '@/lib/familyPrograms';
import { supabase } from '@/lib/supabase';
import { useFamily } from '@/store/FamilyStore';

export type ProgramProps = { data: Programs; today: string; save: (cmd: Command) => void; busy: boolean };

/** The caller remounts on family, persona and day changes. No live records in local storage. */
export function usePrograms(today: string, shared: boolean) {
  const { state, mode, me, update } = useFamily();
  const family = state.familyId;
  const id = me.id;
  const [snapshot, setSnapshot] = useState<Programs>();
  const [error, setError] = useState(false);
  const [busy, setBusy] = useState(false);
  const writing = useRef(false);
  const sequence = useRef(0);
  const readPending = useRef(false);

  const save = useCallback(async (cmd: Command) => {
    if (mode === 'demo') {
      if (cmd.op !== 'read') update(s => s.currentMemberId !== id ? s : {
        ...s, demoPrograms: applyDemo(s.demoPrograms ?? emptyDemo(), id, cmd),
      });
      return;
    }
    const write = cmd.op !== 'read';
    if (writing.current || (!write && readPending.current)) return;
    const seq = ++sequence.current;
    if (write) {
      writing.current = true;
      setBusy(true);
    } else readPending.current = true;
    try {
      if (mode !== 'synced' || !family || !supabase) throw new Error('offline');
      const { data, error } = await supabase.rpc('helper_programs', {
        p_family: family, p_member: id, p_day: today, p_command: cmd,
      });
      if (error || !data?.steps || !data?.votes || !Array.isArray(data.shifts)) throw new Error('unavailable');
      if (seq === sequence.current) {
        setSnapshot(data);
        setError(false);
      }
    } catch {
      if (seq === sequence.current) setError(true);
    } finally {
      if (write) {
        writing.current = false;
        setBusy(false);
      } else readPending.current = false;
    }
  }, [mode, family, id, today, update]);

  useFocusEffect(useCallback(() => {
    if (mode === 'demo') return;
    const refresh = () => void save({ op: 'read' });
    refresh();
    const sub = AppState.addEventListener('change', status => { if (status === 'active') refresh(); });
    const timer = shared ? setInterval(() => { if (AppState.currentState === 'active') refresh(); }, 30000) : null;
    return () => {
      sub.remove();
      if (timer) clearInterval(timer);
    };
  }, [mode, save, shared]));

  return {
    data: mode === 'demo' ? demoSnapshot(state.demoPrograms ?? emptyDemo(), id, state.members, today) : snapshot,
    busy, save, error,
  };
}
