import { Ionicons } from '@expo/vector-icons';
import { router, useFocusEffect, type Href } from 'expo-router';
import { useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Text, View } from 'react-native';
import { Button, Card, Label, Row, Small } from '@/components/ui';
import { usePlus } from '@/components/PlusUpsell';
import { firstStep, type FirstStep } from '@/lib/firstStep';
import { carryText } from '@/lib/talk';
import { useFreeAi } from '@/lib/freeAi';
import { canManageFamily } from '@/lib/scores';
import { clearFreshFamily, clearPendingConnect, readFreshFamily, readPendingConnect } from '@/lib/pendingConnect';
import { useFamily } from '@/store/FamilyStore';
import { colors, space } from '@/theme';
import { FAMILY_FOCUSES, type FamilyFocus } from '@/types';

/**
 * Stage-first onboarding lands a new family on one first step, picked from where they are and what's hardest
 * (or connecting to their provider, if they entered a code). Shown to family helpers until someone starts or
 * dismisses it. Families that signed up before this (no focus, no code, not just created here) don't see it.
 */
export function FirstStepCard({ helper, hold }: { helper: boolean; hold?: boolean }) {
  const { t } = useTranslation('auth');
  const first = useFirstStep(helper, hold);
  if (!first) return null;
  const { step, start, done } = first;
  return (
    <Card tint={colors.bridgeSoft} style={{ gap: space(2.5), borderColor: `${colors.bridge}55` }}>
      <Label>{t('firstStep.label')}</Label>
      <Row style={{ alignItems: 'flex-start' }}>
        <Ionicons name={step.icon} size={22} color={colors.bridge} />
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={{ fontWeight: '800', fontSize: 16, color: colors.ink }}>{t(`firstStep.steps.${step.key}.title`)}</Text>
          <Small style={{ color: colors.ink }}>{t(`firstStep.steps.${step.key}.sub`)}</Small>
        </View>
      </Row>
      <Row style={{ gap: space(2) }}>
        <Button small icon="arrow-forward" title={t('firstStep.start')} onPress={start} />
        <Button small kind="ghost" title={t('firstStep.dismiss')} onPress={done} />
      </Row>
    </Card>
  );
}

/** The first step itself, and starting or putting it away (Today shows it as its one next step while it applies). */
export interface FirstStepNow {
  step: FirstStep;
  start: () => void;
  done: () => void;
}

/** FirstStepCard's rules: the first step while it applies to this person, or null. */
export function useFirstStep(helper: boolean, hold?: boolean): FirstStepNow | null {
  const { t } = useTranslation('auth');
  const { state, update, mode, me } = useFamily();
  const [code, setCode] = useState<string | null>(null);
  // Just created on this device (they may have skipped "What's hardest?"): the Coach is their first step.
  const [fresh, setFresh] = useState<string | null>(null);
  // Without Plus or a free Coach question, an AI step would only open the upgrade screen.
  const plus = usePlus();
  const coach = useFreeAi('coach', plus);
  // Re-read on each visit: connecting in Our Professionals clears the saved code.
  // The fresh mark counts only for the family it was made for (not one joined later on this device).
  const familyId = state.familyId;
  useFocusEffect(
    useCallback(() => {
      void readPendingConnect().then(setCode);
      void readFreshFamily(familyId).then(setFresh);
    }, [familyId]),
  );
  // Only someone who can connect the family gets the provider step; for anyone else the code stays saved for them.
  const usableCode = code && canManageFamily(me, state.members) ? code : null;
  // Today is still asking where things are (StartDetailsCard): the family's own first step waits for that answer, so it
  // fits it. A provider's code doesn't wait (connecting comes first either way).
  if (hold && !usableCode) return null;
  const savedFocus = FAMILY_FOCUSES.includes(fresh as FamilyFocus) ? (fresh as FamilyFocus) : undefined;
  const focus = state.focus ?? savedFocus;
  // Not in the demo: a code saved from a real link stays for when they sign up.
  // A provider's code is still waiting to be used, whenever it came: it shows past the first step, and to whoever can use it.
  if (mode !== 'synced' || (!usableCode && (!helper || state.firstStepDoneAt || (!focus && fresh === null)))) return null;
  // An AI step only once a free Coach question is known to be left (unknown counts as none, so nothing leads to a paywall).
  const step = firstStep(state.stage, focus, usableCode, plus || (coach.left ?? 0) > 0, plus);
  // Only a parent or partner sets the money rules: it stays on their card, and starting it here would clear it for them.
  if (step.key === 'money' && !canManageFamily(me, state.members)) return null;
  const done = () => {
    // Dismissing a provider's code leaves the family's own first step, which shows next.
    if (usableCode) {
      setCode(null);
      void clearPendingConnect();
      return;
    }
    setFresh(null);
    void clearFreshFamily();
    // No focus: the server may predate first_step_done_at, so there's nothing to stamp.
    if (state.focus && !state.firstStepDoneAt) update((s) => ({ ...s, firstStepDoneAt: new Date().toISOString() }));
  };
  const start = () => {
    // A provider's code stays until it's used (Our Professionals clears it), so backing out doesn't lose it.
    if (!usableCode) done();
    // The question waits under a one-time token (carryText): its words never sit in the address bar.
    if (step.ask) router.push({ pathname: '/(tabs)/coach', params: { ask: carryText(t(`firstStep.ask.${step.ask}`)) } });
    else router.push(step.href as Href);
  };
  return { step, start, done };
}
