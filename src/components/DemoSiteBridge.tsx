import { router, usePathname } from 'expo-router';
import { useEffect, useRef } from 'react';
import { Platform } from 'react-native';
import { viewAs } from '@/lib/demoPersona';
import { useFamily } from '@/store/FamilyStore';

/**
 * Set only in the web build made for the website's demo page (scripts/export-site-demo.sh). That build holds the
 * sample family on the visitor's own browser and has no accounts: the page around it runs a guided tour by sending
 * the app where to go. Nothing here exists in the phone app or the signed-in web app.
 */
export const DEMO_SITE = Platform.OS === 'web' && process.env.EXPO_PUBLIC_DEMO_SITE === '1';

const TYPE = 'familybridge-demo';

// A screen to open once the demo that was asked for has started. Kept outside the component: starting a demo
// remounts everything under the store, this bridge included, and what it was waiting to do has to outlive that.
let pending: { mode: 'demo' | 'proDemo'; path: string } | null = null;
let opening: ReturnType<typeof setTimeout> | null = null;
/** A newer ask replaces whatever an older one was still waiting to do. */
const forget = () => {
  pending = null;
  if (opening) clearTimeout(opening);
  opening = null;
};
type Ask = { type?: unknown; action?: unknown; role?: unknown; path?: unknown; who?: unknown };

/** A screen inside the app (with at most one plain setting, such as ?tab=documents): no address of its own, nothing to run. */
const safePath = (p: unknown): string | null =>
  typeof p === 'string' && p.length <= 120 && /^\/[A-Za-z0-9/()_\-[\]]*(\?[a-z]+=[A-Za-z0-9_-]+)?$/.test(p) && !p.includes('//') ? p : null;

/**
 * Lets the demo page that frames this app (the same website, nothing else) start the family or professional demo,
 * open a screen, and switch which family member is looking. It also tells that page where the visitor is, so the tour
 * can follow along. Messages from any other origin, or from anything but the framing page, are ignored.
 */
export function DemoSiteBridge() {
  const { mode, state, startDemo, leaveDemo, update } = useFamily();
  const pathname = usePathname();
  const modeNow = useRef(mode);
  modeNow.current = mode;
  const members = useRef(state.members);
  members.current = state.members;

  useEffect(() => {
    if (!DEMO_SITE || typeof window === 'undefined' || window.parent === window) return;
    const onMessage = (e: MessageEvent) => {
      if (e.origin !== window.location.origin || e.source !== window.parent) return;
      const ask = (e.data ?? {}) as Ask;
      if (ask.type !== TYPE) return;
      if (ask.action === 'start') {
        const want = ask.role === 'pro' ? 'proDemo' : 'demo';
        const path = safePath(ask.path);
        forget();
        if (modeNow.current === want) {
          if (path) router.replace(path as never);
          return;
        }
        if (path) pending = { mode: want, path };
        if (modeNow.current === 'demo' || modeNow.current === 'proDemo' || modeNow.current === 'adminDemo') leaveDemo();
        startDemo(want === 'proDemo' ? 'pro' : 'family');
      } else if (ask.action === 'go') {
        const path = safePath(ask.path);
        forget();
        if (path) router.push(path as never);
      } else if (ask.action === 'as' && modeNow.current === 'demo') {
        const who = members.current.find((m) => !m.left && (ask.who === 'recovery' ? m.role === 'recovery' : m.role !== 'recovery' && m.role !== 'professional'));
        // Each person's Coach conversation is their own: the tour's switch starts the other person's empty.
        if (who) update((s) => viewAs(s, who.id));
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [leaveDemo, startDemo, update]);

  // Once the demo asked for is up (and the app has sent the visitor to its first screen), open the screen asked for.
  useEffect(() => {
    if (!DEMO_SITE || !pending || pending.mode !== mode) return;
    const { path } = pending;
    forget();
    // Not cleared when this unmounts: it may be remounted once more as the demo settles, and the screen is still owed.
    opening = setTimeout(() => {
      opening = null;
      router.replace(path as never);
    }, 150);
  }, [mode]);

  // Where the visitor is now, for the tour beside the app.
  useEffect(() => {
    if (!DEMO_SITE || typeof window === 'undefined' || window.parent === window) return;
    const me = state.members.find((m) => m.id === state.currentMemberId);
    window.parent.postMessage({ type: TYPE, event: 'state', mode, path: pathname, viewer: me?.role === 'recovery' ? 'recovery' : 'helper' }, window.location.origin);
  }, [mode, pathname, state.members, state.currentMemberId]);

  return null;
}
