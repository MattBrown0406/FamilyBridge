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
    // Existing Live Coaching voice fixtures exercise the iPhone request contract.
    if (!(name in deps) && name === 'react-native' && path === 'src/lib/liveCoach.ts') return { Platform: { OS: 'ios' } };
    if (!(name in deps) && name === '@/lib/androidChannel') return loadModule('src/lib/androidChannel.ts', deps, globals);
    if (!(name in deps) && name === '@/components/partners/CalendarInvite') return { CalendarInvite: 'CalendarInvite' };
    if (!(name in deps) && name === '@/lib/visitDates') return loadModule('src/lib/visitDates.ts', {});
    if (!(name in deps) && name === '@/components/care/SharingPreview') return { SharingPreview: 'SharingPreview' };
    if (!(name in deps) && name === '@/components/MoneyTimeline') return { MoneyTimeline: 'MoneyTimeline' };
    // The edge functions' shared body reader (no imports of its own) is the real one unless a test passes its own.
    if (!(name in deps) && /(^|\/)_shared\/body\.ts$/.test(name)) return loadModule('supabase/functions/_shared/body.ts', {});
    // 7.0 data layer: the family store's cache and offline queue are off (always online, nothing kept on the phone)
    // unless a test gives its own (data-layer7.test.ts runs the real ones).
    if (!(name in deps) && name === '@/data/familyData') return familyDataOff();
    // Moved out of the family store unchanged (7.0): they run for real, on the store's own doubles.
    if (!(name in deps) && ['@/data/accountData', '@/data/familyStart', '@/data/sessionRead', '@/store/familyOnboarding'].includes(name)) return loadModule(`src/${name.slice(2)}.ts`, deps, globals);
    // 7.0 data layer: the features' table specs (src/data/features) are plain code over the importer's own dates and
    // careMap, so the real ones load with the importer's dependencies.
    if (!(name in deps) && /^@\/data\/features\/[a-z]+$/i.test(name)) return loadModule(`src/${name.slice(2)}.ts`, deps);
    // The medication note's wording and rules are plain functions with no imports: the real ones.
    if (!(name in deps) && /(^|\/)_shared\/mat\.ts$/.test(name)) return loadModule('supabase/functions/_shared/mat.ts', {});
    // The Claude model and its schema-failure check (December 21): plain constants, the real ones.
    if (!(name in deps) && /(^|\/)_shared\/model\.ts$/.test(name)) return loadModule('supabase/functions/_shared/model.ts', {});
    // square.ts's admin email goes through the real sender, with the test's own Deno and fetch.
    if (!(name in deps) && name === './email.ts' && path.endsWith('_shared/square.ts')) return loadModule('supabase/functions/_shared/email.ts', {}, globals);
    // The shared coaching playbook (7.0) is frozen text with no imports: the real one.
    if (!(name in deps) && /(^|\/)_shared\/playbook\.ts$/.test(name)) return loadModule('supabase/functions/_shared/playbook.ts', {});
    // Taking a link out of the address bar (December 2) is plain code over the page's own window and the screen's own
    // navigation: the real one, with the importer's react-native (a phone, where it does nothing, unless it says web).
    if (!(name in deps) && name === '@/lib/linkAddress') return loadModule('src/lib/linkAddress.ts', { 'react-native': { Platform: deps['react-native']?.Platform ?? { OS: 'ios' } } }, globals);
    // Where a link, an email or a code may break (round 4) is a plain function with no imports: the real one.
    if (!(name in deps) && name === '@/lib/unsplit') return loadModule('src/lib/unsplit.ts', {});
    // Insights' "what was said" and "next step" readers are plain functions: the real ones.
    if (!(name in deps) && name === '@/lib/insightView') return loadModule('src/lib/insightView.ts', {});
    // The model's crisis check (7.0) runs in the background after the word check: off in tests of other things
    // (crisis-check.test.ts tests it).
    if (!(name in deps) && name === '@/lib/crisisCheck') return { useCrisisCheck: () => () => {}, checkCrisisInBackground: () => {} };
    // Whether the crisis screen is in front (a plain flag): the real one, fresh for each module loaded.
    if (!(name in deps) && name === '@/lib/crisisOpen') return loadModule('src/lib/crisisOpen.ts', {});
    // useCare keeps a purchase's mark on the device; a test that cares passes its own storage.
    if (!(name in deps) && name === '@react-native-async-storage/async-storage' && path === 'src/store/useCare.ts') return { __esModule: true, default: { getItem: async () => null, setItem: async () => {} } };
    // Screens' crisis checks (the real wording is tested in crisis-wording.test.ts).
    const checksCrisis = ['src/components/care/Thread.tsx', 'app/tools/professional/[orgId].tsx', 'app/tools/outreach.tsx', 'app/tools/check-in.tsx', 'app/onboarding.tsx'].includes(path);
    if (!(name in deps) && checksCrisis && name === '@/components/safety/CrisisNotice') return { CrisisNotice: 'CrisisNotice' };
    if (!(name in deps) && checksCrisis && name === '@/lib/coach') return { looksLikeCrisis: () => false };
    // Who the server says is locked out of money requests (money_locks): not asked in tests of other things, as on a
    // server from before the function (the phone's own rules stand alone).
    if (!(name in deps) && name === '@/lib/moneyLocks') return { loadMoneyLocks: async () => null };
    // "Remove mine" on a hard moment or an ask (December 2): a plain confirm button, by name, for tests of the rest.
    if (!(name in deps) && name === '@/components/ConfirmButton' && ['app/tools/right-now.tsx', 'app/tools/ask.tsx'].includes(path)) return { ConfirmButton: 'ConfirmButton' };
    // The receipt card tells the requester how a parent decided (a push asked of the server): nothing is asked in tests
    // of the rest (journey-fixes.test.ts passes its own to see it asked).
    if (!(name in deps) && name === '@/lib/notify' && path === 'src/components/ReceiptAttach.tsx') return { notifyFamily: () => {} };
    // Small screens' pieces a test of something else needn't name.
    if (!(name in deps) && name === '@/components/LeaveFamily') return { LeaveFamily: 'LeaveFamily' };
    if (!(name in deps) && (name === '@/lib/recoveryRows' || name === './recoveryRows')) return loadModule('src/lib/recoveryRows.ts', {});
    if (!(name in deps) && name === '@/lib/tabDrafts') return loadModule('src/lib/tabDrafts.ts', { react: deps.react });
    if (!(name in deps) && name === '@/lib/webLink') return loadModule('src/lib/webLink.ts', {});
    if (!(name in deps) && name === '@/lib/links') return { APP_STORE_URL: 'https://apps.apple.com/app/id1' };
    // The admin check's retry and the billing screen's plan phases (December 2): plain functions, the real ones. The
    // admin portal's entry card is a name to screens that only place it.
    if (!(name in deps) && name === '@/lib/adminCheck') return loadModule('src/lib/adminCheck.ts', {});
    if (!(name in deps) && name === '@/lib/billingPhase') return loadModule('src/lib/billingPhase.ts', {});
    if (!(name in deps) && name === '@/components/admin/AdminEntry') return { AdminEntry: 'AdminEntry' };
    // How a typed code is read (December 2): a plain function, the real one.
    if (!(name in deps) && name === '@/lib/codes') return loadModule('src/lib/codes.ts', {});
    // Where a row of tabs scrolls to show the chosen one (December 2): a plain function, the real one.
    if (!(name in deps) && name === '@/lib/revealTab') return loadModule('src/lib/revealTab.ts', {});
    // Reading again when a screen or the app comes back (December 2): screens' tests of other things never come back.
    if (!(name in deps) && name === '@/lib/useOnReturn') return { useOnReturn: () => {} };
    if (!(name in deps) && name === '@/lib/orgName') return loadModule('src/lib/orgName.ts', {});
    if (!(name in deps) && name === '@/lib/demoAge') return loadModule('src/lib/demoAge.ts', {});
    if (!(name in deps) && name === '@/lib/meetingNext') return loadModule('src/lib/meetingNext.ts', {});
    if (!(name in deps) && name === '@/lib/id' && path === 'app/tools/professional/[orgId].tsx') return { uid: () => 'id' };
    if (!(name in deps) && name === '@/lib/messageAudience') return loadModule('src/lib/messageAudience.ts', {});
    if (!(name in deps) && name === '@/lib/medTimes') return loadModule('src/lib/medTimes.ts', {});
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
    // Asking for an App Store rating (Nov 30): screens' tests don't ask Apple for anything.
    if (!(name in deps) && name === '@/lib/ratingPrompt') return { noteGoodMoment: async () => false, markFirstUse: async () => {} };
    if (!(name in deps) && name === '@/lib/practiceCode') return { practiceNameForCode: async () => null, checkPracticeCode: async () => 'failed' };
    // Smoother start (November 24): the share sheet, and Today's start cards (tests of their own: smoother-start.test.ts).
    if (!(name in deps) && name === '@/lib/shareText') return { shareText: async () => 'shared' };
    if (!(name in deps) && name === '@/components/InviteNextCard') return { InviteNextCard: () => null };
    if (!(name in deps) && name === '@/components/StartDetailsCard') return { StartDetailsCard: () => null, useStartDetails: () => ({ pending: false, finish() {} }) };
    if (!(name in deps) && name === '@/lib/confirmLink') return { CONFIRM_REDIRECT: 'https://app.familybridgeapp.com/email-confirmed', confirmResult: () => 'ok', forgetConfirmation: () => {} };
    // What the reset page keeps of its link (no imports of its own): the real one, which the store clears at sign-out.
    if (!(name in deps) && name === '@/lib/resetLink') return loadModule('src/lib/resetLink.ts', {});
    // The Coach tab's one-time send token and the earbud check's native piece (November 20 audit).
    if (!(name in deps) && name === '@/lib/talk' && path === 'app/(tabs)/coach.tsx') return { takeAutoSend: () => null, takeCarried: () => null, TALK_QUESTION_MAX: 3000 };
    // Words handed from one screen to the next under a one-time token (src/lib/talk.ts): in other screens' tests the
    // token is the words themselves.
    if (!(name in deps) && name === '@/lib/talk') return { carryText: (text: string) => text, takeCarried: (token: unknown) => (typeof token === 'string' ? token : null) };
    // 7.0 Today: the tools under a Coach answer (tests of their own: today-next-step.test.ts).
    if (!(name in deps) && name === '@/components/today/CoachNextTools') return { CoachNextTools: () => null };
    if (!(name in deps) && name === '@/lib/coachRoutes') return loadModule('src/lib/coachRoutes.ts', {});
    if (!(name in deps) && name === '@/lib/nextStep') return loadModule('src/lib/nextStep.ts', {});
    // 7.0 first run: the real answers and rules, over a storage of the test's own (empty unless it gives one).
    if (!(name in deps) && name === '@/lib/firstRun') {
      const disk = new Map<string, string>();
      return loadModule('src/lib/firstRun.ts', { '@react-native-async-storage/async-storage': deps['@react-native-async-storage/async-storage'] ?? { __esModule: true, default: { getItem: async (k: string) => disk.get(k) ?? null, setItem: async (k: string, v: string) => { disk.set(k, v); }, removeItem: async (k: string) => { disk.delete(k); } } } });
    }
    if (!(name in deps) && name === '../../modules/audio-route') return { onRouteLost: () => () => {}, currentOutputs: () => [], canPlayClips: () => false, playClip: () => false, stopClip: () => {}, preparePlayback: () => {}, endPlayback: () => {} };
    // Live Coaching's setup guide (December 5): nothing to render in a screen's harness unless a test gives its own.
    if (!(name in deps) && name === '@/components/BoundaryReflection') return { BoundaryReflection: 'BoundaryReflection' };
    if (!(name in deps) && name === '@/components/live/FollowUp') return { FollowUp: 'FollowUp' };
    if (!(name in deps) && name === '@/components/live/SetupGuide') return { LiveSetupGuide: () => null };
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
    // Signing out with edits waiting asks first (7.0); screens' tests of other things go straight on.
    if (!(name in deps) && name === '@/components/signOutGuard') return { confirmSignOut: async () => true };
    // The directory's practice-side pieces have their own tests (directory-pro.test.ts).
    if (!(name in deps) && name === '@/components/care/Preparation') return { Preparation: 'Preparation', PracticeBrief: 'PracticeBrief' };
    if (!(name in deps) && name === '@/components/care/FamilyPlan') return { FamilyPlan: 'FamilyPlan', PlanReview: 'PlanReview', PlanNotices: 'PlanNotices' };
    if (!(name in deps) && name === '@/components/pro/InterventionGroups') return { InterventionGroups: 'InterventionGroups' };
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
    // 7.0 switches + numbers (track B): anonymous usage counts do nothing, every switch is on, and the outcome pieces
    // are stand-ins, unless a test gives its own (usage.test.ts, feature-switches.test.ts, outcomes7.test.ts test them).
    if (!(name in deps) && name === '@/lib/usage') return { track() {}, startUsage() {}, setUsageActive() {}, flushUsage: async () => 0, eventsFromChange: () => [], usageOff: async () => false, setUsageOff: async () => {} };
    if (!(name in deps) && name === '@/lib/featureSwitches') return { useFeature: () => true, featureOn: () => true, loadFeatureSwitches: async () => {}, PROTECTED: new Set(), SWITCH_KEYS: [], SWITCH_DEFAULTS: {} };
    if (!(name in deps) && name === '@/lib/outcomes7') return loadOutcomes7();
    if (!(name in deps) && name === '@/components/SwitchesAndUsage') return { SwitchesAndUsage: () => null };
    if (!(name in deps) && name === '@/components/usage/UsageOptOut') return { UsageOptOut: () => null };
    if (!(name in deps) && name === '@/components/admin/FeatureSwitchesAdmin') return { FeatureSwitchesAdmin: 'FeatureSwitchesAdmin' };
    if (!(name in deps) && name === '@/components/admin/UsageReportAdmin') return { UsageReportAdmin: 'UsageReportAdmin' };
    if (!(name in deps) && name === '@/components/outcomes/PracticeOutcomes') return { ProofLines: () => null, proofLines: () => [] };
    if (!(name in deps) && name === '@/components/outcomes/useStageChanges') return { useStageChanges: () => ({ changes: null, loading: false }) };
    if (!(name in deps) && name === '@/components/outcomes/FamilyOutcomes') return { FamilyOutcomes: () => null };
    // The respect filter's client side is plain functions with no imports: the real one (moderation.test.ts tests it).
    if (!(name in deps) && name === '@/lib/moderation') return loadModule('src/lib/moderation.ts', {});
    // Who counts as a family helper (not the person in recovery, not a professional member) is one plain rule: the real one.
    if (!(name in deps) && name === '@/data/tools') return loadModule('src/data/tools.ts', { '@/theme': { colors: new Proxy({}, { get: () => '#000' }) } });
    // Plain rules with nothing to stand in for: Live Coaching's "listening stopped by itself" and the demo's persona switch.
    if (!(name in deps) && name === '@/lib/liveListening') return loadModule('src/lib/liveListening.ts', {});
    if (!(name in deps) && name === '@/lib/demoPersona') return loadModule('src/lib/demoPersona.ts', {});
    // When the invite card comes back after "Not now": plain rules with no imports (invite-card-returns.test.ts tests them).
    if (!(name in deps) && name === '@/lib/inviteCardSnooze') return loadModule('src/lib/inviteCardSnooze.ts', {});
    assert.ok(name in deps, `Missing dependency: ${name}`);
    return deps[name];
  }, exports, ...Object.values(globals));
  return exports;
}

/**
 * The real outcomes proof (src/lib/outcomes7.ts) over the real Alignment Check analysis (together.ts), with the real
 * day keys and a dates module whose formatting needs no i18n.
 */
export function loadOutcomes7(extra: Record<string, any> = {}) {
  const dayKeys = loadModule('src/lib/dayKeys.ts', {});
  const dates = loadModule('src/lib/dates.ts', { '@/i18n': { __esModule: true, default: { t: (k: string) => k, language: 'en' } }, './dayKeys': dayKeys });
  const together = loadModule('src/lib/together.ts', { '@/lib/dates': dates, '@/lib/recoveryDays': loadModule('src/lib/recoveryDays.ts', { '@/lib/dates': dates }) });
  return loadModule('src/lib/outcomes7.ts', { '@/lib/dayKeys': dayKeys, '@/lib/together': together, ...extra });
}

export function deferred<T = any>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(r => { resolve = r; });
  return { promise, resolve };
}
export const tick = () => new Promise<void>(r => setImmediate(r));

/** The family store's 7.0 data layer, switched off: online, nothing kept on the phone, nothing waiting. */
export function familyDataOff() {
  return {
    cachedFamilyNow: () => null, closeAccount: async () => {}, forgetFamilies() {}, openAccount: () => undefined, remember() {}, restoringAccount: () => null,
    isOnline: () => true, onReconnect: () => () => {}, compactEdit: (prev: any, next: any) => ({ prev, next }), editId: () => 'edit', mayWait: () => false,
    onEditsChange: () => () => {}, queueEdit: async () => null, sendWaiting: async () => {}, setEditSender() {}, waitingEdits: () => 0,
    isNetworkFailure: () => false, featureForTable: () => undefined, featureNamed: () => undefined,
    markReachable() {}, touchesKeptLists: () => false, SendLater: class SendLater extends Error {}, queueAllowed: () => true,
  };
}
