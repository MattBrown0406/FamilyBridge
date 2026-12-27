import { loadModule } from './module';
import { miniReact, nodes, texts } from './miniReact';
import * as accessLog from '../../src/lib/accessLog';
import * as refusedDraft from '../../src/lib/refusedDraft';

export const ALL_ON = { money: true, meetings: true, appointments: true, meds: true, tests: true, plan: true, checkins: true, chat: true };
export const ALL_OFF = { money: false, meetings: false, appointments: false, meds: false, tests: false, plan: false, checkins: false, chat: false };
const tick = () => new Promise((r) => setImmediate(r));

/** The practice's family file (the real screen and its own tabs), with its panels from other files stubbed. */
export function mountFile(o: { link?: any; family?: any; update?: (fn: any) => any; params?: any; mode?: string } = {}) {
  const m = miniReact();
  const logged: string[] = [];
  const pushed: any[] = [];
  const link = { id: 'l1', familyId: 'f1', kind: 'ongoing', scopes: ALL_ON, guidance: '', createdAt: '2026-10-01T00:00:00Z', ...o.link };
  const family = { familyName: 'The Riveras', members: [{ id: 'm1', name: 'Ana', role: 'parent' }], checkIns: [], meetings: [], appointments: [], financeRequests: [], financeRules: {}, wins: [], boundaries: [], goals: [], relapsePlan: { warningSigns: [] }, meetingGoals: {}, ...o.family };
  const row: any = { c: { link, family }, status: 'active', lovedOne: null, daysSober: null, signals: [], tasks: [], messages: [], sessions: [], overdue: 0, awaitingSince: null };
  const pro: any = { meId: 's1', org: { id: 'o1' }, staff: [], notes: [], cases: [row.c] };
  const update = o.update ?? (async () => 'saved');
  const { default: FamilyFile } = loadModule('app/pro/family/[id].tsx', {
    '@expo/vector-icons': { Ionicons: 'I' },
    'expo-router': { Stack: { Screen: 'S' }, router: { push: (r: any) => pushed.push(r) }, useFocusEffect: () => {}, useLocalSearchParams: () => ({ id: 'f1', ...o.params }) },
    react: m.react, 'react/jsx-runtime': { jsx: m.jsx, jsxs: m.jsx, Fragment: 'F' },
    'react-i18next': { useTranslation: () => ({ t: (k: string) => k }) },
    'react-native': { ActivityIndicator: 'AI', AppState: { addEventListener: () => ({ remove() {} }) }, Pressable: 'Pressable', Text: 'Text', TextInput: 'TextInput', View: 'View' },
    '@/components/care/ScopeToggles': { SCOPE_ICON: {} }, '@/components/care/Segmented': { Segmented: 'Segmented' }, '@/components/care/StatusPill': { StatusPill: 'StatusPill' },
    '@/components/care/TaskList': { TaskList: 'TaskList' }, '@/components/pro/InviteToPractice': { InviteToPractice: 'InviteToPractice' }, '@/components/pro/ProChat': { ProChat: 'ProChat' },
    '@/components/pro/ProInsights': { ProInsights: 'ProInsights' }, '@/components/pro/ProJourney': { ProJourney: 'ProJourney' }, '@/components/pro/ProTests': { ProTests: 'ProTests' },
    '@/components/care/Thread': { Thread: 'Thread' }, '@/components/ConfirmButton': { ConfirmButton: 'ConfirmButton' }, '@/components/DateTimeField': { DateTimeField: 'DateTimeField' },
    '@/components/ui': new Proxy({}, { get: (_o, k) => String(k) }),
    '@/lib/dates': { addDays: (d: Date) => d, dayKey: () => '2026-11-01', fmtDay: () => '', fmtWhen: () => '', isThisMonth: () => false, money: () => '', parseDay: () => new Date(), relTime: () => '' },
    '@/lib/serverClock': { serverNowMs: () => Date.now() }, '@/lib/financeRules': { moneyEventAt: () => '' }, '@/lib/id': { uid: () => 'new' }, '@/lib/labels': { apptName: () => '' },
    '@/lib/refusedDraft': refusedDraft, '@/lib/accessLog': accessLog,
    '@/lib/scores': { answeringMembers: () => [], apptAttendance: () => null, boundaryAlignment: () => null, familyMembers: (f: any) => f.members, medAdherence: () => null, meetingsThisWeek: () => 0, moneyThisMonth: () => 0, pct: () => '' },
    '@/lib/signals': { medianReplyHours: () => null }, '@/lib/shownFile': { fileShown: () => {} },
    '@/components/pro/GuidanceCard': { GuidanceCard: 'GuidanceCard' }, '@/components/pro/ProErrorBanner': { ProErrorBanner: 'ProErrorBanner' },
    '@/store/FamilyStore': { useFamily: () => ({ mode: o.mode ?? 'pro' }) },
    '@/store/ProStore': { usePro: () => ({ pro, me: { role: 'owner' }, update, staffName: () => 'Kim', logView: (_f: string, a: string) => logged.push(a), loading: false, error: null }) },
    '@/components/pro/ReferralFitDraft': { ReferralFitDraft: 'ReferralFitDraft' },
    '@/components/pro/TogetherSummary': { TogetherSummary: 'TogetherSummary' }, '@/store/useCaseload': { useCaseload: () => ({ rows: [row] }) },
    '@/theme': { colors: {}, radius: {}, space: () => 0 }, '@/types': { SCOPES: Object.keys(ALL_ON) },
    '@/components/care/signalText': { signalText: () => '' },
  }, { setInterval: () => 0, clearInterval: () => {} });
  const view = () => m.render(() => FamilyFile());
  const all = () => nodes(view());
  return {
    view, all, logged, pushed, row,
    tabs: () => all().find((n) => n.type === 'Segmented').props,
    go: (tab: string) => { all().find((n) => n.type === 'Segmented').props.onChange(tab); view(); },
    press: (title: string) => all().find((n) => n.props?.title === title).props.onPress(),
    says: (s: string) => texts(view()).includes(s),
    tick,
  };
}
