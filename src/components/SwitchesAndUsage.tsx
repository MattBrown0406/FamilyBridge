import { useSegments } from 'expo-router';
import { useEffect, useRef } from 'react';
import { AppState } from 'react-native';
import { loadFeatureSwitches } from '@/lib/featureSwitches';
import { markFirstUse } from '@/lib/ratingPrompt';
import { eventsFromChange, flushUsage, setUsageActive, startUsage, track } from '@/lib/usage';
import { useFamily, type Mode } from '@/store/FamilyStore';
import type { FamilyState } from '@/types';

const DEMOS: readonly Mode[] = ['demo', 'proDemo', 'adminDemo'];
/** Modes with a real account: the switches are read for it (its family, or none yet). */
const SIGNED_IN: readonly Mode[] = ['noFamily', 'pending', 'synced', 'pro', 'proPending'];

/** The family whose switches apply in this mode: its id, '' for an account without one, null for none (signed out, demo). */
export function switchesFamily(mode: Mode, familyId: string | undefined): string | null | undefined {
  if (mode === 'loading' || mode === 'offline') return undefined; // not settled (or no network): keep what's in use
  if (DEMOS.includes(mode) || !SIGNED_IN.includes(mode)) return null;
  return mode === 'synced' || mode === 'pending' ? familyId ?? '' : '';
}

/**
 * Mounted once beside the screens (app/_layout.tsx): reads the feature switches at launch and when the family changes,
 * counts the launch, onboarding's start and this person's first steps (src/lib/usage.ts), and sends what's waiting when
 * the app goes to the background. Draws nothing.
 */
export function SwitchesAndUsage() {
  const { mode, state } = useFamily();
  const seg = useSegments() as string[];
  const family = switchesFamily(mode, state.familyId);

  useEffect(() => {
    if (family === undefined) return;
    void loadFeatureSwitches(family);
  }, [family]);

  // Counting runs only for a signed-in account (never a signed-out visitor, never a demo), from the first mode that says
  // so. Offline keeps the account's counting on (events just wait or drop).
  const started = useRef(false);
  useEffect(() => {
    if (mode === 'loading' || mode === 'offline') return;
    const on = SIGNED_IN.includes(mode);
    setUsageActive(on);
    if (!on || started.current) return;
    started.current = true;
    startUsage();
  }, [mode]);

  useEffect(() => {
    if (seg[0] === 'onboarding' && mode === 'noFamily') track('onboarding_started');
  }, [seg, mode]);

  // The App Store rating's five days count from the first time a signed-in family loads on this phone (kept once).
  useEffect(() => {
    if (mode === 'synced') void markFirstUse();
  }, [mode]);

  // This person's first check-in, Coach question and plan item, as they happen on this phone.
  const prev = useRef<FamilyState | null>(null);
  useEffect(() => {
    if (mode !== 'synced') {
      prev.current = null;
      return;
    }
    for (const e of eventsFromChange(prev.current, state)) track(e);
    prev.current = state;
  }, [mode, state]);

  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'background' || s === 'inactive') void flushUsage();
    });
    return () => sub.remove();
  }, []);

  return null;
}
