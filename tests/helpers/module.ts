import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { execFileSync } from 'node:child_process';
import ts from 'typescript';

// Each file's JavaScript, by its source text: a test that builds many harnesses loads the same files again and again,
// and transpiling them each time made some files take most of a minute on a loaded machine (enough to hit a runner's
// per-file timeout). The output depends only on the source, so a cached copy is the same module.
const transpiled = new Map<string, string>();

/** Actual TS module, injected platform/IO boundaries, optional read-only baseline. */
export function loadModule(path: string, deps: Record<string, any>, globals: Record<string, any> = {}) {
  const source = process.env.AUDIT_BASELINE
    ? execFileSync('git', ['show', `${process.env.AUDIT_BASELINE}:${path}`], { encoding: 'utf8' })
    : readFileSync(path, 'utf8');
  let code = transpiled.get(source);
  if (code === undefined) {
    code = ts.transpileModule(source, { compilerOptions: {
      module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2022, jsx: ts.JsxEmit.ReactJSX, esModuleInterop: true,
    } }).outputText;
    transpiled.set(source, code);
  }
  const exports: any = {};
  new Function('require', 'exports', ...Object.keys(globals), code)((name: string) => {
    // The edge functions' shared body reader (no imports of its own) is the real one unless a test passes its own.
    if (!(name in deps) && /(^|\/)_shared\/body\.ts$/.test(name)) return loadModule('supabase/functions/_shared/body.ts', {});
    // The medication note's wording and rules are plain functions with no imports: the real ones.
    if (!(name in deps) && /(^|\/)_shared\/mat\.ts$/.test(name)) return loadModule('supabase/functions/_shared/mat.ts', {});
    // square.ts's admin email goes through the real sender, with the test's own Deno and fetch.
    if (!(name in deps) && name === './email.ts' && path.endsWith('_shared/square.ts')) return loadModule('supabase/functions/_shared/email.ts', {}, globals);
    // useCare keeps a purchase's mark on the device; a test that cares passes its own storage.
    if (!(name in deps) && name === '@react-native-async-storage/async-storage' && path === 'src/store/useCare.ts') return { __esModule: true, default: { getItem: async () => null, setItem: async () => {} } };
    // Screens' crisis checks (the real wording is tested in crisis-wording.test.ts).
    const checksCrisis = ['src/components/care/Thread.tsx', 'app/tools/professional/[orgId].tsx', 'app/tools/outreach.tsx', 'app/tools/check-in.tsx', 'app/onboarding.tsx'].includes(path);
    if (!(name in deps) && checksCrisis && name === '@/components/safety/CrisisNotice') return { CrisisNotice: 'CrisisNotice' };
    if (!(name in deps) && checksCrisis && name === '@/lib/coach') return { looksLikeCrisis: () => false };
    // Small screens' pieces a test of something else needn't name.
    if (!(name in deps) && (name === '@/lib/recoveryRows' || name === './recoveryRows')) return loadModule('src/lib/recoveryRows.ts', {});
    if (!(name in deps) && name === '@/lib/tabDrafts') return loadModule('src/lib/tabDrafts.ts', { react: deps.react });
    if (!(name in deps) && name === '@/lib/webLink') return loadModule('src/lib/webLink.ts', {});
    if (!(name in deps) && name === '@/lib/links') return { APP_STORE_URL: 'https://apps.apple.com/app/id1' };
    if (!(name in deps) && name === '@/lib/orgName') return loadModule('src/lib/orgName.ts', {});
    if (!(name in deps) && name === '@/lib/demoAge') return loadModule('src/lib/demoAge.ts', {});
    if (!(name in deps) && name === '@/lib/meetingNext') return loadModule('src/lib/meetingNext.ts', {});
    if (!(name in deps) && name === '@/lib/id' && path === 'app/tools/professional/[orgId].tsx') return { uid: () => 'id' };
    if (!(name in deps) && name === '@/lib/messageAudience') return loadModule('src/lib/messageAudience.ts', {});
    if (!(name in deps) && name === '@/lib/newRow') return loadModule('src/lib/newRow.ts', {});
    // The practice-licence rules are plain functions: the real ones, over the test's own careMap when it gives one.
    if (!(name in deps) && name === '@/lib/chatRelease') {
      const careMap = deps['@/store/careMap'] ?? {
        serverNowMs: (now = Date.now()) => now,
        isLinkLive: (l: { status: string; expiresAt?: string }, now = Date.now()) => l.status === 'active' && (!l.expiresAt || Date.parse(l.expiresAt) > now),
      };
      return loadModule('src/lib/chatRelease.ts', { '@/store/careMap': careMap, '@/types': loadModule('src/types.ts', {}) });
    }
    // The release cards on Today, the chat and a practice's page have tests of their own (chat-release.test.ts).
    if (!(name in deps) && name === '@/components/directory/ReportReview') return { ReportReview: () => null };
    // Screens that only ask whether anyone is listed (Our Professionals): unknown, as offline.
    if (!(name in deps) && name === '@/lib/directory' && /professionals\.tsx$/.test(path)) return { directoryHasListings: async () => null };
    if (!(name in deps) && name === '@/components/plan/PlanNotices') return { PracticePlanNotices: () => null, FamilyPlanEnded: () => null };
    // Patterns across the family (November 20): screens that show or pass them on get none unless a test gives some.
    if (!(name in deps) && name === '@/components/WebSignOut') return { WebSignOut: () => null };
    if (!(name in deps) && name === '@/components/safety/EmergencyFooter') return { EmergencyFooter: () => null };
    // The real shape check (src/lib/responseLike.ts, Nov 25): tests of errors, edge calls and timeouts exercise it as shipped.
    if (!(name in deps) && name === '@/lib/responseLike') return loadModule('src/lib/responseLike.ts', {});
    if (!(name in deps) && name === '@/lib/practiceCode') return { practiceNameForCode: async () => null, checkPracticeCode: async () => 'failed' };
    // Smoother start (November 24): the share sheet, and Today's start cards (tests of their own: smoother-start.test.ts).
    if (!(name in deps) && name === '@/lib/shareText') return { shareText: async () => 'shared' };
    if (!(name in deps) && name === '@/components/InviteNextCard') return { InviteNextCard: () => null };
    if (!(name in deps) && name === '@/components/StartDetailsCard') return { StartDetailsCard: () => null, useStartDetails: () => ({ pending: false, finish() {} }) };
    if (!(name in deps) && name === '@/lib/confirmLink') return { CONFIRM_REDIRECT: 'https://app.familybridgeapp.com/email-confirmed', confirmResult: () => 'ok' };
    // The Coach tab's one-time send token and the earbud check's native piece (November 20 audit).
    if (!(name in deps) && name === '@/lib/talk' && path === 'app/(tabs)/coach.tsx') return { takeAutoSend: () => null, TALK_QUESTION_MAX: 3000 };
    // 7.0 Today: the tools under a Coach answer (tests of their own: today-next-step.test.ts).
    if (!(name in deps) && name === '@/components/today/CoachNextTools') return { CoachNextTools: () => null };
    if (!(name in deps) && name === '@/lib/coachRoutes') return loadModule('src/lib/coachRoutes.ts', {});
    if (!(name in deps) && name === '@/lib/nextStep') return loadModule('src/lib/nextStep.ts', {});
    // 7.0 first run: the real answers and rules, over a storage of the test's own (empty unless it gives one).
    if (!(name in deps) && name === '@/lib/firstRun') {
      const disk = new Map<string, string>();
      return loadModule('src/lib/firstRun.ts', { '@react-native-async-storage/async-storage': deps['@react-native-async-storage/async-storage'] ?? { __esModule: true, default: { getItem: async (k: string) => disk.get(k) ?? null, setItem: async (k: string, v: string) => { disk.set(k, v); }, removeItem: async (k: string) => { disk.delete(k); } } } });
    }
    if (!(name in deps) && name === '../../modules/audio-route') return { onRouteLost: () => () => {}, currentOutputs: () => [] };
    if (!(name in deps) && name === '@/components/insights/FamilyPatternsCard') return { FamilyPatternsCard: () => null, patternsForCoach: () => null, patternHelperIds: () => [] };
    // Intake and reports' parts have tests of their own (intake.test.ts, reports.test.ts).
    if (!(name in deps) && name === '@/components/intake/IntakeParts') return { ProIntake: () => null, IntakeSetupSection: () => null, IntakeCard: () => null, IntakePrompt: () => null };
    if (!(name in deps) && name === '@/components/reports/ReportParts') return { ProReports: () => null, AuthorizationCards: () => null, AuthorizationPrompt: () => null };
    if (!(name in deps) && name === '@/components/care/ChatRelease') return { ChatReleasePrompt: () => null, ChatReleaseStatus: () => null, ChatReleaseForm: () => null, ReleaseWho: () => null, useMyRelease: () => null };
    // The location and document rules are plain functions with nothing to stand in for.
    if (!(name in deps) && name === '@/lib/locationRules') return loadModule('src/lib/locationRules.ts', {});
    if (!(name in deps) && name === '@/lib/documentRules') return loadModule('src/lib/documentRules.ts', { '../types': loadModule('src/types.ts', {}) });
    // The family's directory pieces have tests of their own (directory-family.test.ts).
    if (!(name in deps) && name === '@/components/directory/RateProfessionals') return { RateProfessionals: () => null, Stars: () => null };
    if (!(name in deps) && name === '@/components/directory/StatePicker') return { StatePicker: () => null };
    if (!(name in deps) && name === '@/components/admin/AdminLoading') return { AdminLoading: 'AdminLoading' };
    if (!(name in deps) && name === '@/components/pro/ProNotLoaded') return { ProNotLoaded: 'ProNotLoaded' };
    if (!(name in deps) && name === '@/components/pro/ProDocuments') return { ProDocuments: 'ProDocuments' };
    if (!(name in deps) && name === '@/components/unsavedChanges') return { confirmLeave: async () => true, useUnsavedGuard() {} };
    // The directory's practice-side pieces have their own tests (directory-pro.test.ts).
    if (!(name in deps) && name === '@/components/pro/DirectoryRequests') return { DirectoryRequests: 'DirectoryRequests' };
    if (!(name in deps) && name === '@/components/pro/ListingSection') return { ListingSection: 'ListingSection' };
    if (!(name in deps) && name === '@/components/admin/DirectoryAdmin') return { DirectoryAdmin: 'DirectoryAdmin' };
    // Proof for money requests (November 27): the kinds' list and rules are plain functions (the real ones); the money
    // screen's new parts are stand-ins unless a test gives its own (money-proof.test.ts tests them).
    if (!(name in deps) && (name === '@/lib/moneyTypes' || name === '../lib/moneyTypes')) return loadModule('src/lib/moneyTypes.ts', {});
    if (!(name in deps) && /(^|\/)_shared\/moneyTypes(\.ts)?$/.test(name)) return loadModule('supabase/functions/_shared/moneyTypes.ts', {});
    if (!(name in deps) && name === '@/data/demoMoney') return loadModule('src/data/demoMoney.ts', {});
    if (!(name in deps) && name === 'expo-document-picker' && path === 'src/lib/receipts.ts') return { getDocumentAsync: async () => ({ canceled: true, assets: [] }) };
    if (!(name in deps) && path === 'app/tools/finances.tsx') {
      if (name === '@/components/AiConsent') return { useAiConsent: () => ({ granted: true, request: async () => true }) };
      if (name === '@/components/MoneyCheckNote') return { MoneyCheckNote: 'MoneyCheckNote' };
      if (name === '@/components/MoneyFile') return { MoneyFile: 'MoneyFile' };
      if (name === '@/lib/receipts') return { pickMoneyFile: async () => null, requestMoneyCheck: async () => true, checkOnce: async () => false, markSaving: () => {}, uploadReceipt: async () => null };
    }
    // Easy view (November 24): off unless a test turns it on (easy-view.test.ts tests it on its own).
    if (!(name in deps) && name === '@/components/EasyView') return { useEasyView: () => ({ on: false, scale: 1, set: async () => null }), EasyViewProvider: ({ children }: any) => children, EasyViewSwitch: () => null, EasyHomeButton: () => null };
    if (!(name in deps) && name === '@/lib/easyView') return loadModule('src/lib/easyView.ts', {});
    assert.ok(name in deps, `Missing dependency: ${name}`);
    return deps[name];
  }, exports, ...Object.values(globals));
  return exports;
}

export function deferred<T = any>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(r => { resolve = r; });
  return { promise, resolve };
}
export const tick = () => new Promise<void>(r => setImmediate(r));
