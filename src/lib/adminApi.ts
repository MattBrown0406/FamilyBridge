import i18n from '@/i18n';
import { seedPractice } from '@/data/proSeed';
import { seedFamily } from '@/data/seed';
import { functionFailure, type FunctionFailure } from '@/lib/errors';
import { supabase } from '@/lib/supabase';
import type { BillingPeriod, Role } from '@/types';

export interface AdminOverview {
  accounts: number | null;
  families: number;
  practices: number;
  pendingMembers: number;
  pendingStaff: number;
  activeCrisis: number;
  premiumFamilies: number;
  crisisLines: number;
  config: Record<string, unknown>;
}
export interface AdminFamilyRow { id: string; name: string; createdAt: string; members: number; pending: number; practices: string[]; premium: boolean }
export interface AdminMember { id: string; name: string; role: Role; relation: string; status: 'active' | 'pending'; userId: string | null; email: string | null; banned: boolean;
  /** When the member was removed from the family (their row stays, with no account); null or absent while in it. */
  leftAt?: string | null }
export interface AdminLink { id: string; orgId: string; orgName?: string; kind: 'ongoing' | 'crisis'; status: 'active' | 'revoked'; expiresAt: string | null; createdAt: string }
export interface AdminCrisis { includedRemaining: number; credits: number; sessions: { startedAt: string; endsAt: string; source: 'included' | 'purchased' }[] }
export interface AdminFamily { id: string; name: string; inviteCode: string; createdAt: string; recoveryStartDay: string | null; members: AdminMember[]; links: AdminLink[]; crisis?: AdminCrisis }
export interface AdminPracticeRow { id: string; name: string; kind: string; isCrisisLine: boolean; whiteLabelUntil?: string | null; plan?: string; planUntil?: string | null; billingPeriod?: BillingPeriod | null; createdAt: string; staff: number; pending: number; families: number }
export interface AdminStaff { id: string; name: string; title: string; role: 'owner' | 'staff'; status: 'active' | 'pending'; userId: string | null; email: string | null; banned: boolean }
export interface AdminPractice {
  /** How the plan is paid (App Store or Square) and whether it renews. */
  billing?: { source: 'apple' | 'square'; status: string; note: string | null; lastPaymentAt: string | null } | null;
  id: string; name: string; kind: string; isCrisisLine: boolean; whiteLabelUntil?: string | null; plan?: string; planUntil?: string | null; billingPeriod?: BillingPeriod | null; brandName?: string | null; brandPrimary?: string | null; brandLogoPath?: string | null; connectCode: string; staffCode: string; createdAt: string;
  staff: AdminStaff[];
  families: { linkId: string; familyId: string; name?: string; kind: string; status: string; expiresAt: string | null; createdAt: string }[];
}
export interface AdminAccount {
  id: string; email: string; createdAt: string; lastSignIn: string | null; banned: boolean; isAdmin: boolean;
  families: { id: string; name: string; role: string; status: string }[];
  practices: { id: string; name: string; role: string; status: string }[];
}
export interface AdminAudit { id: string; adminEmail: string; action: string; targetType: string; targetId: string | null; detail: Record<string, unknown>; at: string }

export type AdminAction =
  | { action: 'member.update'; id: string; status?: 'active' | 'pending'; role?: Role }
  | { action: 'member.remove'; id: string }
  | { action: 'family.delete'; id: string; confirm: string }
  | { action: 'staff.update'; id: string; status?: 'active' | 'pending'; role?: 'owner' | 'staff' }
  | { action: 'staff.remove'; id: string }
  | { action: 'practice.crisisLine'; id: string; value: boolean }
  | { action: 'practice.whiteLabel'; id: string; until: string | null }
  | { action: 'practice.plan'; id: string; plan: string; until: string | null; period?: BillingPeriod | null }
  | { action: 'practice.regenerateCodes'; id: string }
  | { action: 'practice.delete'; id: string; confirm: string }
  | { action: 'config.set'; key: 'crisis_requires_plus'; value: boolean }
  | { action: 'crisis.grantCredit'; id: string }
  | { action: 'account.ban' | 'account.unban' | 'account.resetPassword'; id: string }
  | { action: 'account.delete'; id: string; confirm: string };

/**
 * An account search: whether it stopped at the server's bound before reading every account (truncated), and whether
 * more matched than it returns (capped, the first 100).
 */
export interface AdminAccountSearch { accounts: AdminAccount[]; truncated: boolean; capped: boolean }
/** `withMeta` answers { accounts, truncated, capped? }; an older admin function answers the plain list. */
export function readAccountSearch(data: unknown): AdminAccountSearch {
  if (Array.isArray(data)) return { accounts: data as AdminAccount[], truncated: false, capped: false };
  const d = (data ?? {}) as Partial<AdminAccountSearch>;
  return { accounts: Array.isArray(d.accounts) ? d.accounts : [], truncated: d.truncated === true, capped: d.capped === true };
}

/** A list that may stop at the server's limit: `capped` says so when the server knows. */
export type AdminList<T> = T[] & { capped?: boolean };
/** `withMeta` answers { [key]: rows, capped }; an older admin function answers the plain list. */
export function readAdminList<T>(data: unknown, key: string): AdminList<T> {
  if (Array.isArray(data)) return data as AdminList<T>;
  const d = (data ?? {}) as Record<string, unknown>;
  const rows = (Array.isArray(d[key]) ? [...(d[key] as T[])] : []) as AdminList<T>;
  rows.capped = d.capped === true;
  return rows;
}

export interface AdminApi {
  overview(): Promise<AdminOverview>;
  families(q?: string): Promise<AdminList<AdminFamilyRow>>;
  family(id: string): Promise<AdminFamily>;
  practices(q?: string): Promise<AdminList<AdminPracticeRow>>;
  practice(id: string): Promise<AdminPractice>;
  accounts(q?: string): Promise<AdminAccountSearch>;
  audit(): Promise<AdminAudit[]>;
  run(a: AdminAction): Promise<void>;
}

/* ---------------- Live: the admin edge function ---------------- */
/** The admin function answers in English sentences; the portal shows them in the admin's language. */
const ADMIN_ERRORS: [RegExp, string][] = [
  [/type the family name/i, 'admin:errors.typeFamily'],
  [/type the practice name/i, 'admin:errors.typePractice'],
  [/type the email/i, 'admin:errors.typeEmail'],
  [/disable your own account/i, 'admin:errors.selfDisable'],
  [/delete your own account/i, 'admin:errors.selfDelete'],
  // Removing a plan whose Square renewal couldn't be stopped (checked before the delete's wording below).
  [/plan wasn.t removed/i, 'admin:errors.squareCancelPlan'],
  [/square renewal/i, 'admin:errors.squareCancel'],
  [/no email on this account/i, 'admin:errors.noEmail'],
  [/^crisis_line$/, 'account:delete.crisisLine'],
  // Deleting the crisis-line practice itself (checked before the general crisis-line words below).
  [/this is the sos crisis line/i, 'admin:errors.crisisLineDelete'],
  // Setting a second practice as the crisis line (only one can be).
  [/crisis[ _]line/i, 'admin:errors.crisisLineTaken'],
  [/^billing_cancel_failed$/, 'account:delete.billingCancelFailed'],
  [/still being set up/i, 'admin:errors.checkoutFinishing'],
  [/^checkout_finishing$/, 'account:delete.checkoutFinishing'],
  [/^last_seat$/, 'admin:errors.lastSeat'],
  [/^last_owner$/, 'admin:errors.lastOwner'],
  [/^last_account$/, 'admin:errors.lastAccount'],
];
function adminFailureText(f: FunctionFailure): string {
  if (f.status === 0) return i18n.t('auth:errors.network');
  if (f.status === 401) return i18n.t('auth:errors.signInFirst');
  if (f.status === 403) return i18n.t('admin:errors.adminsOnly');
  // The admin list couldn't be read just now (the function answers 503): try again, not "something went wrong".
  if (f.status === 503) return i18n.t('admin:errors.busy');
  const hit = ADMIN_ERRORS.find(([re]) => re.test(f.error ?? ''));
  return i18n.t(hit ? hit[1] : 'auth:errors.generic');
}

async function call<T>(body: Record<string, unknown>): Promise<T> {
  if (!supabase) throw new Error(i18n.t('auth:errors.network'));
  const { data, error } = await supabase.functions.invoke('admin', { body });
  if (error) throw new Error(adminFailureText(await functionFailure(error)));
  if (data && typeof data === 'object' && 'error' in data) throw new Error(adminFailureText({ status: 400, error: String((data as { error: string }).error), code: null }));
  return data as T;
}

export const liveAdmin: AdminApi = {
  overview: () => call({ action: 'overview' }),
  families: async (q) => readAdminList<AdminFamilyRow>(await call({ action: 'families', q, withMeta: true }), 'families'),
  family: (id) => call({ action: 'family', id }),
  practices: async (q) => readAdminList<AdminPracticeRow>(await call({ action: 'practices', q, withMeta: true }), 'practices'),
  practice: (id) => call({ action: 'practice', id }),
  accounts: async (q) => readAccountSearch(await call({ action: 'accounts', q, withMeta: true })),
  audit: () => call({ action: 'audit' }),
  run: async (a) => {
    await call(a as unknown as Record<string, unknown>);
  },
};

/* ---------------- Demo: in-memory, built from the demo families ---------------- */
function buildDemo() {
  const now = new Date().toISOString();
  const carter = seedFamily();
  const practice = seedPractice();
  const first = (s: string) => s.split(' ')[0].toLowerCase().replace(/[^a-z]/g, '');
  const surname = (family: string) => family.replace(/^The /, '').replace(/ Family$/, '').toLowerCase().replace(/[^a-z]/g, '');
  const accounts: AdminAccount[] = [];
  const families: AdminFamily[] = practice.cases.map((c) => ({
    id: c.link.familyId,
    name: c.family.familyName,
    inviteCode: Math.random().toString(36).slice(2, 10).toUpperCase(),
    createdAt: c.link.createdAt,
    recoveryStartDay: c.family.recoveryStartDay,
    members: c.family.members.map((m) => {
      const email = `${first(m.name)}@${surname(c.family.familyName)}.example.com`;
      const acct: AdminAccount = { id: `acct-${m.id}`, email, createdAt: c.link.createdAt, lastSignIn: now, banned: false, isAdmin: false, families: [{ id: c.link.familyId, name: c.family.familyName, role: m.role, status: 'active' }], practices: [] };
      accounts.push(acct);
      return { id: m.id, name: m.name, role: m.role, relation: m.relation, status: 'active' as const, userId: acct.id, email, banned: false };
    }),
    links: [{ id: c.link.id, orgId: practice.org.id, orgName: practice.org.name, kind: 'ongoing' as const, status: 'active' as const, expiresAt: null, createdAt: c.link.createdAt }],
    crisis: { includedRemaining: 1, credits: 0, sessions: [] },
  }));
  // A family waiting on approval, to show that flow.
  families.find((f) => f.id === carter.familyId)?.members.push({ id: 'demo-pending-uncle', name: 'Ray', role: 'sibling', relation: 'Uncle', status: 'pending', userId: 'acct-ray', email: 'ray@carter.example.com', banned: false });
  accounts.push({ id: 'acct-ray', email: 'ray@carter.example.com', createdAt: now, lastSignIn: now, banned: false, isAdmin: false, families: [{ id: carter.familyId!, name: carter.familyName, role: 'sibling', status: 'pending' }], practices: [] });

  const practices: AdminPractice[] = [
    {
      id: practice.org.id, name: practice.org.name, kind: practice.org.kind, isCrisisLine: false, whiteLabelUntil: practice.org.whiteLabelUntil, plan: practice.org.plan, planUntil: practice.org.planUntil, billingPeriod: 'quarterly', brandName: practice.org.brandName, brandPrimary: practice.org.brandPrimary, brandLogoPath: practice.org.brandLogoPath, connectCode: 'HARBOR24', staffCode: 'STAFF7Q2', createdAt: now,
      staff: practice.staff.map((s) => {
        const email = `${first(s.name)}@harbor.example.com`;
        accounts.push({ id: `acct-${s.id}`, email, createdAt: now, lastSignIn: now, banned: false, isAdmin: false, families: [], practices: [{ id: practice.org.id, name: practice.org.name, role: s.role, status: s.status }] });
        return { id: s.id, name: s.name, title: s.title, role: s.role, status: s.status, userId: `acct-${s.id}`, email, banned: false };
      }),
      families: practice.cases.map((c) => ({ linkId: c.link.id, familyId: c.link.familyId, name: c.family.familyName, kind: 'ongoing', status: 'active', expiresAt: null, createdAt: c.link.createdAt })),
    },
    {
      id: 'demo-org-crisis', name: 'FamilyBridge Crisis Support', kind: 'interventionist', isCrisisLine: true, connectCode: 'CRISIS01', staffCode: 'FOUNDER1', createdAt: now,
      staff: [{ id: 'demo-staff-founder', name: 'You', title: 'Certified interventionist', role: 'owner', status: 'active', userId: 'acct-you', email: 'you@familybridge.example.com', banned: false }],
      families: [],
    },
  ];
  accounts.unshift({ id: 'acct-you', email: 'you@familybridge.example.com', createdAt: now, lastSignIn: now, banned: false, isAdmin: true, families: [], practices: [{ id: 'demo-org-crisis', name: 'FamilyBridge Crisis Support', role: 'owner', status: 'active' }] });
  return { families, practices, accounts, audit: [] as AdminAudit[], config: { crisis_requires_plus: false } as Record<string, unknown> };
}

let demo: ReturnType<typeof buildDemo> | null = null;
const D = () => (demo ??= buildDemo());
const log = (action: string, targetType: string, targetId: string | null, detail: Record<string, unknown> = {}) =>
  D().audit.unshift({ id: `a-${Date.now()}-${Math.random()}`, adminEmail: 'you@familybridge.example.com', action, targetType, targetId, detail, at: new Date().toISOString() });
const match = (q?: string) => (s: string) => !q || s.toLowerCase().includes(q.toLowerCase());

export const demoAdmin: AdminApi = {
  overview: async () => {
    const d = D();
    return {
      accounts: d.accounts.length,
      families: d.families.length,
      practices: d.practices.length,
      pendingMembers: d.families.flatMap((f) => f.members).filter((m) => m.status === 'pending').length,
      pendingStaff: d.practices.flatMap((p) => p.staff).filter((s) => s.status === 'pending').length,
      activeCrisis: 0,
      premiumFamilies: 0,
      crisisLines: d.practices.filter((p) => p.isCrisisLine).length,
      config: d.config,
    };
  },
  families: async (q) =>
    D().families.filter((f) => match(q)(f.name)).map((f) => ({
      id: f.id, name: f.name, createdAt: f.createdAt,
      members: f.members.filter((m) => m.status === 'active').length,
      pending: f.members.filter((m) => m.status === 'pending').length,
      practices: f.links.filter((l) => l.status === 'active').map((l) => l.orgName ?? ''),
      premium: false,
    })),
  family: async (id) => {
    const f = D().families.find((x) => x.id === id);
    if (!f) throw new Error(i18n.t('admin:errors.familyNotFound'));
    return JSON.parse(JSON.stringify(f));
  },
  practices: async (q) =>
    D().practices.filter((p) => match(q)(p.name)).map((p) => ({
      id: p.id, name: p.name, kind: p.kind, isCrisisLine: p.isCrisisLine, whiteLabelUntil: p.whiteLabelUntil, plan: p.plan, planUntil: p.planUntil, billingPeriod: p.billingPeriod, createdAt: p.createdAt,
      staff: p.staff.filter((s) => s.status === 'active').length, pending: p.staff.filter((s) => s.status === 'pending').length, families: p.families.length,
    })),
  practice: async (id) => {
    const p = D().practices.find((x) => x.id === id);
    if (!p) throw new Error(i18n.t('admin:errors.practiceNotFound'));
    return JSON.parse(JSON.stringify(p));
  },
  accounts: async (q) => ({ accounts: JSON.parse(JSON.stringify(D().accounts.filter((a) => match(q)(a.email)))), truncated: false, capped: false }),
  audit: async () => [...D().audit],
  run: async (a) => {
    const d = D();
    const member = (id: string) => d.families.flatMap((f) => f.members).find((m) => m.id === id);
    const staff = (id: string) => d.practices.flatMap((p) => p.staff).find((s) => s.id === id);
    switch (a.action) {
      case 'member.update': { const m = member(a.id); if (m) { if (a.status) m.status = a.status; if (a.role) m.role = a.role; } break; }
      case 'member.remove': d.families.forEach((f) => (f.members = f.members.filter((m) => m.id !== a.id))); break;
      case 'family.delete': {
        const f = d.families.find((x) => x.id === a.id);
        if (!f || f.name !== a.confirm) throw new Error(i18n.t('admin:errors.typeFamily'));
        d.families = d.families.filter((x) => x.id !== a.id);
        d.practices.forEach((p) => (p.families = p.families.filter((x) => x.familyId !== a.id)));
        break;
      }
      case 'staff.update': { const s = staff(a.id); if (s) { if (a.status) s.status = a.status; if (a.role) s.role = a.role; } break; }
      case 'staff.remove': d.practices.forEach((p) => (p.staff = p.staff.filter((s) => s.id !== a.id))); break;
      case 'practice.crisisLine': { const p = d.practices.find((x) => x.id === a.id); if (p) p.isCrisisLine = a.value; break; }
      case 'practice.plan': { const p = d.practices.find((x) => x.id === a.id); if (p) { p.plan = a.plan; p.planUntil = a.until; p.billingPeriod = a.plan === 'none' ? null : a.period ?? null; } break; }
      case 'practice.whiteLabel': { const p = d.practices.find((x) => x.id === a.id); if (p) p.whiteLabelUntil = a.until; break; }
      case 'practice.regenerateCodes': { const p = d.practices.find((x) => x.id === a.id); if (p) { p.connectCode = Math.random().toString(36).slice(2, 10).toUpperCase(); p.staffCode = Math.random().toString(36).slice(2, 10).toUpperCase(); } break; }
      case 'practice.delete': {
        const p = d.practices.find((x) => x.id === a.id);
        if (!p || p.name !== a.confirm) throw new Error(i18n.t('admin:errors.typePractice'));
        d.practices = d.practices.filter((x) => x.id !== a.id);
        break;
      }
      case 'config.set': d.config[a.key] = a.value; break;
      case 'crisis.grantCredit': { const f = d.families.find((x) => x.id === a.id); if (f?.crisis) f.crisis.credits += 1; break; }
      case 'account.ban': case 'account.unban': {
        if (a.id === 'acct-you') throw new Error(i18n.t('admin:errors.selfDisable'));
        const acct = d.accounts.find((x) => x.id === a.id);
        if (acct) acct.banned = a.action === 'account.ban';
        break;
      }
      case 'account.resetPassword': break;
      case 'account.delete': {
        const acct = d.accounts.find((x) => x.id === a.id);
        if (!acct || acct.email !== a.confirm) throw new Error(i18n.t('admin:errors.typeEmail'));
        d.accounts = d.accounts.filter((x) => x.id !== a.id);
        break;
      }
    }
    const { action, ...rest } = a as { action: string; id?: string; key?: string };
    log(action, action.split('.')[0], (rest.id ?? rest.key ?? null) as string | null, rest as Record<string, unknown>);
  },
};
