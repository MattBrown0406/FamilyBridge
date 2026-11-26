import AsyncStorage from '@react-native-async-storage/async-storage';
import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, Switch, Text, View } from 'react-native';
import { EASY_META, EASY_SCALE, easyApplies, easyFromMeta } from '@/lib/easyView';
import { supabase } from '@/lib/supabase';
import { useFamily } from '@/store/FamilyStore';
import { colors, radius, space } from '@/theme';

/**
 * Easy view on or off for the person using this phone. Saved on their own account (user metadata, like the AI consent),
 * so it follows them to another phone; this phone keeps a copy so it opens the same way offline, and a choice made
 * offline is sent to the account the next time it can be. The demo keeps it on this phone only.
 */
export interface EasyView {
  /** Easy view is showing now (only in a family's own app). */
  on: boolean;
  /** Text grows by this much while it is on (1 when off). */
  scale: number;
  /** Turn it on or off. Answers null once saved to the account, or 'offline' when kept on this phone to send later. */
  set: (on: boolean) => Promise<null | 'offline'>;
}

const OFF: EasyView = { on: false, scale: 1, set: async () => null };
const EasyContext = createContext<EasyView>(OFF);
export const useEasyView = () => useContext(EasyContext);

const keyFor = (who: string) => `familybridge:easyView:${who}`;
/** pending: chosen here and not yet on the account. waiting: saved, until the session shows the new answer. */
type Local = { who: string; on: boolean; pending: boolean; waiting?: boolean };

export function EasyViewProvider({ children }: { children: ReactNode }) {
  const { mode, session } = useFamily();
  const uid = session?.user.id ?? null;
  const who = uid ?? 'demo';
  const meta = easyFromMeta(session?.user.user_metadata);
  const [local, setLocal] = useState<Local | null>(null);
  // Whose copy on this phone has been read: until then the account's answer waits (a choice made here offline, not
  // yet sent, must win over the account's older answer, and be sent).
  const [readFor, setReadFor] = useState<string | null>(null);
  // The website's demo: a visit's choice isn't kept, so a later visit starts as the tour shows it.
  const keep = !!uid || process.env.EXPO_PUBLIC_DEMO_SITE !== '1';
  const remember = (key: string, v: { on: boolean; pending: boolean }) => {
    if (keep) AsyncStorage.setItem(key, JSON.stringify(v)).catch(() => {});
  };

  // This phone's copy, read once per person.
  useEffect(() => {
    let live = true;
    if (!keep) {
      setReadFor(who);
      return;
    }
    AsyncStorage.getItem(keyFor(who))
      .then((raw) => {
        const v = raw ? (JSON.parse(raw) as { on?: unknown; pending?: unknown }) : null;
        if (live && v && typeof v.on === 'boolean') setLocal((cur) => (cur?.who === who ? cur : { who, on: v.on as boolean, pending: v.pending === true }));
      })
      .catch(() => {})
      .finally(() => {
        if (live) setReadFor(who);
      });
    return () => {
      live = false;
    };
  }, [who]); // eslint-disable-line react-hooks/exhaustive-deps

  const mine = local?.who === who ? local : null;

  // The account's answer once the session shows it (a save from here, or a change made on another phone).
  useEffect(() => {
    if (!uid || readFor !== uid || meta === undefined || mine?.pending) return;
    if (mine?.waiting && meta !== mine.on) return;
    if (mine && mine.on === meta && !mine.waiting) return;
    setLocal({ who: uid, on: meta, pending: false });
    remember(keyFor(uid), { on: meta, pending: false });
  }, [uid, readFor, meta, mine?.on, mine?.pending, mine?.waiting]); // eslint-disable-line react-hooks/exhaustive-deps

  const send = useCallback(
    async (on: boolean): Promise<null | 'offline'> => {
      if (!uid || !supabase) return null;
      try {
        const { error } = await supabase.auth.updateUser({ data: { [EASY_META]: on } });
        if (error) throw error;
      } catch {
        return 'offline';
      }
      setLocal((cur) => (cur?.who === uid && cur.on === on ? { who: uid, on, pending: false, waiting: true } : cur));
      remember(keyFor(uid), { on, pending: false });
      await supabase.auth.refreshSession().catch(() => {});
      return null;
    },
    [uid],
  );

  // A choice made offline goes to the account the next time this person is signed in here.
  useEffect(() => {
    if (uid && mine?.pending && (mode === 'synced' || mode === 'pending' || mode === 'noFamily')) void send(mine.on);
  }, [uid, mine?.pending, mode]); // eslint-disable-line react-hooks/exhaustive-deps

  const set = useCallback(
    async (on: boolean) => {
      // Shown at once, and kept on this phone first: a lost connection never undoes the person's choice.
      setLocal({ who, on, pending: !!uid });
      remember(keyFor(who), { on, pending: !!uid });
      return send(on);
    },
    [who, uid, send, keep], // eslint-disable-line react-hooks/exhaustive-deps
  );

  const chosen = mine && (mine.pending || mine.waiting || meta === undefined) ? mine.on : (meta ?? mine?.on ?? false);
  const on = easyApplies(mode) && chosen;
  const value = useMemo<EasyView>(() => ({ on, scale: on ? EASY_SCALE : 1, set }), [on, set]);
  return <EasyContext.Provider value={value}>{children}</EasyContext.Provider>;
}

/** Settings: the Easy view switch, with what it does. Always the person's own choice (their account, their phone). */
export function EasyViewSwitch() {
  const { t } = useTranslation('easy');
  const easy = useEasyView();
  const { mode } = useFamily();
  const [note, setNote] = useState<string | null>(null);
  if (!easyApplies(mode)) return null;
  const toggle = async (on: boolean) => {
    setNote(null);
    const r = await easy.set(on);
    setNote(r === 'offline' ? t('settings.savedOnPhone') : on ? t('settings.turnedOn') : t('settings.turnedOff'));
  };
  return (
    <View style={{ gap: space(2) }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: space(3), backgroundColor: colors.card, borderRadius: radius.md, borderWidth: 1, borderColor: colors.line, padding: space(4) }}>
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={{ fontSize: 16 * easy.scale, fontWeight: '800', color: colors.ink }}>{t('settings.title')}</Text>
          <Text style={{ fontSize: 13 * easy.scale, lineHeight: 18 * easy.scale, color: colors.muted }}>{t('settings.body')}</Text>
        </View>
        <Switch value={easy.on} onValueChange={(v) => void toggle(v)} accessibilityLabel={t('settings.title')} />
      </View>
      {note ? (
        <Text accessibilityLiveRegion="polite" style={{ fontSize: 13 * easy.scale, color: colors.ink }}>
          {note}
        </Text>
      ) : null}
    </View>
  );
}

/**
 * In Easy view, a screen opened from a notification or a link (outside the three tabs) gets a big way back Home: back to
 * the tabs already open underneath (a replace would stack a second copy of them).
 */
export function EasyHomeButton() {
  const { t } = useTranslation('easy');
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={t('home')}
      onPress={() => router.dismissTo('/')}
      hitSlop={8}
      style={({ pressed }) => ({ flexDirection: 'row', alignItems: 'center', gap: 6, minHeight: 44, paddingHorizontal: 14, marginRight: 8, borderRadius: radius.pill, backgroundColor: colors.bridge, opacity: pressed ? 0.8 : 1 })}
    >
      <Ionicons name="home" size={20} color="#fff" />
      <Text style={{ color: '#fff', fontWeight: '800', fontSize: 17 }}>{t('home')}</Text>
    </Pressable>
  );
}
