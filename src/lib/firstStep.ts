import type { FamilyFocus, FamilyStage } from '@/types';

/** The one first step a new family lands on, from where they are and what's hardest (asked at sign-up). */
export interface FirstStep {
  /** Display text lives in `auth` under `firstStep.steps.<key>.{title,sub}`. */
  key: string;
  icon: 'link' | 'medkit' | 'chatbubbles' | 'wallet' | 'shield-checkmark' | 'git-branch' | 'heart' | 'sparkles' | 'calendar' | 'document-text';
  href: string;
  /** Opens the AI Coach with this question ready to send (text lives in `auth` under `firstStep.ask.<key>`). */
  ask?: string;
}

/** Steps that need AI (the Coach, or text rewrites). */
const AI_STEPS = new Set(['askTreatment', 'askRelapse', 'askStart', 'outreach']);
/** Without Plus or a free AI allowance, an AI step would open the upgrade screen: a check-in on yourself instead. */
const NO_AI_STEP: FirstStep = { key: 'checkin', icon: 'heart', href: '/tools/check-in' };
/** Reading discharge papers needs Plus (no free allowance covers it): their care on the calendar instead. */
const NO_PLUS_AFTERCARE: FirstStep = { key: 'appointments', icon: 'calendar', href: '/tools/appointments' };

/**
 * A provider code wins (connecting is how their care team sees them). Otherwise safety first, then the step that
 * answers what they said is hardest, adjusted for the stage (e.g. "getting them help" means something different
 * when the loved one is already in treatment).
 */
export function firstStep(stage: FamilyStage, focus: FamilyFocus | undefined, providerCode?: string | null, ai = true, plus = ai): FirstStep {
  const code = providerCode?.trim().toUpperCase();
  if (code) return { key: 'connect', icon: 'link', href: `/tools/professionals?code=${encodeURIComponent(code)}` };
  const step = pick(stage, focus);
  if (!plus && step.key === 'aftercare') return NO_PLUS_AFTERCARE;
  return !ai && AI_STEPS.has(step.key) ? NO_AI_STEP : step;
}

function pick(stage: FamilyStage, focus: FamilyFocus | undefined): FirstStep {
  switch (focus) {
    case 'safety':
      return { key: 'naloxone', icon: 'medkit', href: '/tools/naloxone' };
    case 'treatment':
      if (stage === 'treatment') return { key: 'aftercare', icon: 'document-text', href: '/tools/aftercare' };
      if (stage === 'recovery') return { key: 'appointments', icon: 'calendar', href: '/tools/appointments' };
      return { key: 'askTreatment', icon: 'sparkles', href: '/(tabs)/coach', ask: 'getHelp' };
    case 'talking':
      return { key: 'outreach', icon: 'chatbubbles', href: '/tools/outreach' };
    case 'money':
      return { key: 'money', icon: 'wallet', href: '/tools/finances' };
    case 'boundaries':
      return { key: 'boundaries', icon: 'shield-checkmark', href: '/tools/boundaries' };
    case 'relapse':
      return stage === 'active'
        ? { key: 'askRelapse', icon: 'sparkles', href: '/(tabs)/coach', ask: 'relapse' }
        : { key: 'relapse', icon: 'git-branch', href: '/tools/relapse-plan' };
    case 'myself':
      return { key: 'checkin', icon: 'heart', href: '/tools/check-in' };
    default:
      // No answer: the AI Coach is the most useful first stop for any family.
      return { key: 'askStart', icon: 'sparkles', href: '/(tabs)/coach', ask: stage };
  }
}
