import type { Href } from 'expo-router';

/**
 * Where tapping a notification leads. Pushes carry `{ event, id }` (supabase/functions/notify, pattern-shifts,
 * pro-digest); the app's own reminders carry `{ route }` (src/lib/reminders.ts). Pure: what the app already has loaded
 * comes in `ctx`, and a row it hasn't read yet (a message that only just arrived) falls back to the list that shows it.
 * null: stay where you are (an unknown event, or one meant for the other side of the app).
 */
export interface NotificationRouteContext {
  /** 'family': a synced family account. 'practice': a professional's account (the screens under app/pro). */
  mode: 'family' | 'practice';
  /** FamilyBridge admin (checked on the server). */
  isAdmin?: boolean;
  /** Family mode: the family's side of its practices, as loaded (FamilyState.care) and its asks. */
  family?: {
    links?: readonly { id: string; orgId: string; status?: string; kind?: string }[];
    messages?: readonly { id: string; orgId: string }[];
    tasks?: readonly { id: string; orgId: string }[];
    handoffs?: readonly { id: string; toOrgId: string }[];
    asks?: readonly { id: string; kind: string }[];
  };
  /** Practice mode: the caseload and its messages and handoffs, as loaded (ProState). */
  practice?: {
    cases?: readonly { link: { id: string; familyId: string } }[];
    messages?: readonly { id: string; familyId: string }[];
    handoffs?: readonly { id: string; familyId: string }[];
  };
}

/** Local reminders' screens (src/lib/reminders.ts): only these are followed from a notification's `route`. */
const REMINDER_ROUTES = ['/tools/medications', '/tools/appointments', '/tools/naloxone', '/tools/outreach'] as const;

const FAMILY_ROUTES: Record<string, Href> = {
  member_pending: '/tools/family',
  finance_request: '/tools/finances',
  finance_vote: '/tools/finances',
  finance_receipt: '/tools/finances',
  // A parent decided on this person's receipt (accepted, a new photo asked for, or new requests unlocked).
  finance_receipt_decision: '/tools/finances',
  pause: '/chat',
  pro_chat: '/chat',
  appointment_missed: '/tools/appointments',
  win: '/tools/wins',
  boundary_proposed: '/tools/boundaries',
  pact_updated: '/tools/pact',
  trust_earned: '/tools/trust',
  moment: '/tools/right-now',
  warning_sign: '/tools/radar',
  came_home: '/tools/radar',
  location_request: '/tools/location',
  location_answer: '/tools/location',
  directory_answer: '/tools/find-professional',
  // "What changed lately" (ShiftsCard) is on Insights.
  pattern_shift: '/tools/insights',
  // A Family Insights read (its push may be a safety check): the safety warning is first on Insights.
  insight: '/tools/insights',
  // Every pending referral or invitation is reviewed on Our Professionals.
  handoff_request: '/tools/professionals',
  // A lab result is ready, corrected or rejected (supabase/functions/lab-results): the result is with the drug tests.
  lab_result: '/tools/drug-tests',
};

const practicePage = (orgId: string, tab?: 'messages' | 'tasks'): Href => ({ pathname: '/tools/professional/[orgId]', params: tab ? { orgId, tab } : { orgId } });
const familyFile = (id: string, tab?: string): Href => ({ pathname: '/pro/family/[id]', params: tab ? { id, tab } : { id } });
const PROFESSIONALS: Href = '/tools/professionals';
const str = (x: unknown): string | undefined => (typeof x === 'string' && x.length > 0 ? x : undefined);

export function routeForNotification(data: unknown, ctx: NotificationRouteContext): Href | null {
  if (!data || typeof data !== 'object') return null;
  const d = data as Record<string, unknown>;
  const event = str(d.event);
  const id = str(d.id);

  if (!event) {
    // A reminder this phone scheduled for itself: family screens only, and only the known ones.
    const route = str(d.route);
    return ctx.mode === 'family' && route && (REMINDER_ROUTES as readonly string[]).includes(route) ? (route as Href) : null;
  }

  // Email-only today, but if they ever come as a push: admins only, whichever side of the app they're in.
  if (event === 'listing_pending' || event === 'listing_changed') return ctx.isAdmin ? '/admin' : null;

  if (event === 'support_update') return ctx.mode === 'practice' ? '/pro/support' : '/tools/support-center';
  if (ctx.mode === 'practice') {
    const p = ctx.practice ?? {};
    switch (event) {
      case 'pro_digest':
        return '/pro';
      case 'directory_request':
        return '/pro/inbox';
      case 'practice_full':
        // At the plan's family limit (sent to owners): the plan and billing screen.
        return '/pro/billing';
      case 'care_message': {
        // A family wrote to the practice: that family's messages, else the Messages tab (the message isn't read yet).
        const fid = id && p.messages?.find((m) => m.id === id)?.familyId;
        return fid ? familyFile(fid, 'messages') : '/pro/inbox';
      }
      case 'crisis_started': {
        // id is the SOS link: the family waits in its messages.
        const fid = id && p.cases?.find((c) => c.link.id === id)?.link.familyId;
        return fid ? familyFile(fid, 'messages') : '/pro/inbox';
      }
      case 'handoff_accepted': {
        const fid = id && (p.handoffs?.find((h) => h.id === id)?.familyId ?? p.cases?.find((c) => c.link.id === id)?.link.familyId);
        return fid ? familyFile(fid) : '/pro';
      }
      default:
        // Everything else is the family side's: never a family screen in practice mode.
        return null;
    }
  }

  const f = ctx.family ?? {};
  // Own keys only: an event named like an Object method ('constructor') is unknown, not a route.
  const fixed = Object.prototype.hasOwnProperty.call(FAMILY_ROUTES, event) ? FAMILY_ROUTES[event] : undefined;
  if (fixed) return fixed;
  switch (event) {
    case 'care_message': {
      const org = id && f.messages?.find((m) => m.id === id)?.orgId;
      return org ? practicePage(org, 'messages') : PROFESSIONALS;
    }
    case 'care_task': {
      const org = id && f.tasks?.find((x) => x.id === id)?.orgId;
      return org ? practicePage(org, 'tasks') : PROFESSIONALS;
    }
    case 'care_completed': {
      // id is the link that ended: its practice's page (ended care can still be rated there).
      const org = id && f.links?.find((l) => l.id === id)?.orgId;
      return org ? practicePage(org) : PROFESSIONALS;
    }
    case 'handoff_accepted': {
      const org = id && f.handoffs?.find((h) => h.id === id)?.toOrgId;
      return org ? practicePage(org) : PROFESSIONALS;
    }
    case 'crisis_started': {
      // Sent to the crisis line's staff; a family that sees it goes to its SOS session, else Crisis & Safety.
      const org = id && f.links?.find((l) => l.id === id)?.orgId;
      return org ? practicePage(org, 'messages') : '/tools/crisis';
    }
    case 'report_authorization': {
      // The request's practice isn't in the push. With one ongoing practice it's theirs (its page has the card);
      // otherwise Today, which shows every request waiting for an answer.
      const orgs = [...new Set((f.links ?? []).filter((l) => l.status === 'active' && l.kind !== 'crisis').map((l) => l.orgId))];
      return orgs.length === 1 ? practicePage(orgs[0]) : '/';
    }
    case 'ask': {
      // The loved one asked for help: the plan for that window. Anything else asked: One voice. Not loaded yet:
      // Today, which shows both.
      const kind = id && f.asks?.find((a) => a.id === id)?.kind;
      return kind === 'help' ? '/tools/treatment-plan' : kind ? '/tools/ask' : '/';
    }
    default:
      // Practice-only events (pro_digest, directory_request, practice_full) and anything unknown.
      return null;
  }
}
