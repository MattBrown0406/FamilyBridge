import { useFocusEffect } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import { useFamily } from '@/store/FamilyStore';
import { supabase } from '@/lib/supabase';
import { demoAction, type Action, type Snapshot } from '@/lib/partnerPrograms';

export interface Panel {
  data: Snapshot;
  org: string;
  link: string | null;
  busy: boolean;
  send: (cmd: Action) => Promise<boolean>;
  demo: boolean;
}

// Each route keys this component by account, organization and link. A late response
// from a previous scope can only update the old, unmounted instance.
export function usePartner(org: string, link: string | null, member: string | null, sample?: Snapshot) {
  const { refresh } = useFamily();
  const [data, set] = useState<Snapshot | null | undefined>(sample);
  const [busy, wait] = useState(false);
  const [error, fail] = useState(false);
  const locked = useRef(false);
  const demo = !!sample;
  const send = useCallback(
    async (cmd: Action) => {
      if (locked.current) return false;
      if (demo) {
        set((s) => (s ? demoAction(s, cmd) : s));
        return true;
      }
      locked.current = true;
      wait(true);
      try {
        if (!supabase) throw new Error();
        const response = await supabase.rpc('organization_programs', {
          p_org: org,
          p_link: link,
          p_member: member,
          p_action: cmd,
        });
        if (response.error) throw response.error;
        set(response.data);
        fail(false);
        if (cmd.op === 'accept' || cmd.op === 'leave') void refresh();
        return true;
      } catch {
        fail(true);
        if (cmd.op === 'read') set(undefined);
        return false;
      } finally {
        locked.current = false;
        wait(false);
      }
    },
    [org, link, member, demo, refresh],
  );
  useFocusEffect(
    useCallback(() => {
      if (!demo) void send({ op: 'read' });
    }, [send, demo]),
  );
  return { data, busy, send, error, demo, org, link };
}
