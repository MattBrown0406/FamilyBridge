import AsyncStorage from '@react-native-async-storage/async-storage';
import { getLocales } from 'expo-localization';
import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import en_common from '@/locales/en/common.json';
import es_common from '@/locales/es/common.json';
import en_auth from '@/locales/en/auth.json';
import es_auth from '@/locales/es/auth.json';
import en_approval from '@/locales/en/approval.json';
import es_approval from '@/locales/es/approval.json';
import en_today from '@/locales/en/today.json';
import es_today from '@/locales/es/today.json';
import en_chat from '@/locales/en/chat.json';
import es_chat from '@/locales/es/chat.json';
import en_coach from '@/locales/en/coach.json';
import es_coach from '@/locales/es/coach.json';
import en_plan from '@/locales/en/plan.json';
import es_plan from '@/locales/es/plan.json';
import en_tools from '@/locales/en/tools.json';
import es_tools from '@/locales/es/tools.json';
import en_finances from '@/locales/en/finances.json';
import es_finances from '@/locales/es/finances.json';
import en_meetings from '@/locales/en/meetings.json';
import es_meetings from '@/locales/es/meetings.json';
import en_appointments from '@/locales/en/appointments.json';
import es_appointments from '@/locales/es/appointments.json';
import en_medications from '@/locales/en/medications.json';
import es_medications from '@/locales/es/medications.json';
import en_boundaries from '@/locales/en/boundaries.json';
import es_boundaries from '@/locales/es/boundaries.json';
import en_goals from '@/locales/en/goals.json';
import es_goals from '@/locales/es/goals.json';
import en_relapse from '@/locales/en/relapse.json';
import es_relapse from '@/locales/es/relapse.json';
import en_familyMeeting from '@/locales/en/familyMeeting.json';
import es_familyMeeting from '@/locales/es/familyMeeting.json';
import en_wins from '@/locales/en/wins.json';
import es_wins from '@/locales/es/wins.json';
import en_checkin from '@/locales/en/checkin.json';
import es_checkin from '@/locales/es/checkin.json';
import en_care from '@/locales/en/care.json';
import es_care from '@/locales/es/care.json';
import en_crisis from '@/locales/en/crisis.json';
import es_crisis from '@/locales/es/crisis.json';
import en_family from '@/locales/en/family.json';
import es_family from '@/locales/es/family.json';
import en_subscription from '@/locales/en/subscription.json';
import es_subscription from '@/locales/es/subscription.json';
import en_moderation from '@/locales/en/moderation.json';
import es_moderation from '@/locales/es/moderation.json';
import en_reminders from '@/locales/en/reminders.json';
import es_reminders from '@/locales/es/reminders.json';
import en_receipts from '@/locales/en/receipts.json';
import es_receipts from '@/locales/es/receipts.json';
import en_pro from '@/locales/en/pro.json';
import es_pro from '@/locales/es/pro.json';
import en_careTeam from '@/locales/en/careTeam.json';
import es_careTeam from '@/locales/es/careTeam.json';
import en_admin from '@/locales/en/admin.json';
import es_admin from '@/locales/es/admin.json';
import en_live from '@/locales/en/live.json';
import es_live from '@/locales/es/live.json';
import en_talk from '@/locales/en/talk.json';
import es_talk from '@/locales/es/talk.json';
import en_tests from '@/locales/en/tests.json';
import es_tests from '@/locales/es/tests.json';
import en_aftercare from '@/locales/en/aftercare.json';
import es_aftercare from '@/locales/es/aftercare.json';
import en_letters from '@/locales/en/letters.json';
import es_letters from '@/locales/es/letters.json';
import en_insights from '@/locales/en/insights.json';
import en_rehearse from '@/locales/en/rehearse.json';
import es_insights from '@/locales/es/insights.json';
import es_rehearse from '@/locales/es/rehearse.json';
import en_account from '@/locales/en/account.json';
import es_account from '@/locales/es/account.json';
import en_ai from '@/locales/en/ai.json';
import es_ai from '@/locales/es/ai.json';
import en_together from '@/locales/en/together.json';
import es_together from '@/locales/es/together.json';
import en_partners from '@/locales/en/partners.json';
import en_journey from '@/locales/en/journey.json';
import en_program from '@/locales/en/program.json';
import es_partners from '@/locales/es/partners.json';
import es_journey from '@/locales/es/journey.json';
import es_program from '@/locales/es/program.json';
import en_safety from '@/locales/en/safety.json';
import es_safety from '@/locales/es/safety.json';
import en_finder from '@/locales/en/finder.json';
import es_finder from '@/locales/es/finder.json';
import en_location from '@/locales/en/location.json';
import es_location from '@/locales/es/location.json';
import en_documents from '@/locales/en/documents.json';
import es_documents from '@/locales/es/documents.json';
import en_shifts from '@/locales/en/shifts.json';
import es_shifts from '@/locales/es/shifts.json';
import en_directory from '@/locales/en/directory.json';
import es_directory from '@/locales/es/directory.json';
import en_listing from '@/locales/en/listing.json';
import es_listing from '@/locales/es/listing.json';
import en_intake from '@/locales/en/intake.json';
import es_intake from '@/locales/es/intake.json';
import en_reports from '@/locales/en/reports.json';
import es_reports from '@/locales/es/reports.json';
import en_easy from '@/locales/en/easy.json';
import es_easy from '@/locales/es/easy.json';
import en_outcomes from '@/locales/en/outcomes.json';
import es_outcomes from '@/locales/es/outcomes.json';
import en_switches from '@/locales/en/switches.json';
import es_switches from '@/locales/es/switches.json';
import en_usage from '@/locales/en/usage.json';
import es_usage from '@/locales/es/usage.json';
import en_hubs from '@/locales/en/hubs.json';
import es_hubs from '@/locales/es/hubs.json';
import en_nextStep from '@/locales/en/nextStep.json';
import es_nextStep from '@/locales/es/nextStep.json';
import en_firstRun from '@/locales/en/firstRun.json';
import es_firstRun from '@/locales/es/firstRun.json';
import en_recovery from '@/locales/en/recovery.json';
import es_recovery from '@/locales/es/recovery.json';

export type Language = 'en' | 'es';
export const LANGUAGES: { code: Language; label: string }[] = [
  { code: 'en', label: 'English' },
  { code: 'es', label: 'Español' },
];
export const NAMESPACES = ['common', 'auth', 'approval', 'today', 'chat', 'coach', 'plan', 'tools', 'finances', 'meetings', 'appointments', 'medications', 'boundaries', 'goals', 'relapse', 'familyMeeting', 'wins', 'checkin', 'care', 'crisis', 'family', 'subscription', 'moderation', 'reminders', 'receipts', 'pro', 'careTeam', 'admin', 'live', 'tests', 'aftercare', 'letters', 'insights', 'ai', 'account', 'rehearse', 'together', 'program', 'safety', 'finder', 'location', 'documents', 'shifts', 'directory', 'listing', 'intake', 'reports', 'outcomes', 'switches', 'usage', 'talk', 'easy', 'nextStep', 'firstRun', 'recovery', 'hubs'] as const;
const KEY = 'familybridge:language';

// The website's demo sits beside a tour written in English that names the app's buttons, so it opens in English
// whatever the browser's language (a visitor can still switch in the app's settings).
const demoSite = process.env.EXPO_PUBLIC_DEMO_SITE === '1';
const device = !demoSite && getLocales()[0]?.languageCode?.startsWith('es') ? 'es' : 'en';

// Resources are bundled, so init is synchronous and the first render is already translated.
i18n.use(initReactI18next).init({
  resources: {
    en: { common: en_common, auth: en_auth, approval: en_approval, today: en_today, chat: en_chat, coach: en_coach, plan: en_plan, tools: en_tools, finances: en_finances, meetings: en_meetings, appointments: en_appointments, medications: en_medications, boundaries: en_boundaries, goals: en_goals, relapse: en_relapse, familyMeeting: en_familyMeeting, wins: en_wins, checkin: en_checkin, care: en_care, crisis: en_crisis, family: en_family, subscription: en_subscription, moderation: en_moderation, reminders: en_reminders, receipts: en_receipts, pro: en_pro, careTeam: en_careTeam, admin: en_admin, live: en_live, tests: en_tests, aftercare: en_aftercare, letters: en_letters, insights: en_insights, ai: en_ai, account: en_account, rehearse: en_rehearse, together: en_together, partners: en_partners, journey: en_journey, program: en_program, safety: en_safety, finder: en_finder, location: en_location, documents: en_documents, shifts: en_shifts, directory: en_directory, listing: en_listing, intake: en_intake, reports: en_reports, talk: en_talk, easy: en_easy, outcomes: en_outcomes, switches: en_switches, usage: en_usage, hubs: en_hubs, nextStep: en_nextStep, firstRun: en_firstRun, recovery: en_recovery },
    es: { common: es_common, auth: es_auth, approval: es_approval, today: es_today, chat: es_chat, coach: es_coach, plan: es_plan, tools: es_tools, finances: es_finances, meetings: es_meetings, appointments: es_appointments, medications: es_medications, boundaries: es_boundaries, goals: es_goals, relapse: es_relapse, familyMeeting: es_familyMeeting, wins: es_wins, checkin: es_checkin, care: es_care, crisis: es_crisis, family: es_family, subscription: es_subscription, moderation: es_moderation, reminders: es_reminders, receipts: es_receipts, pro: es_pro, careTeam: es_careTeam, admin: es_admin, live: es_live, tests: es_tests, aftercare: es_aftercare, letters: es_letters, insights: es_insights, ai: es_ai, account: es_account, rehearse: es_rehearse, together: es_together, partners: es_partners, journey: es_journey, program: es_program, safety: es_safety, finder: es_finder, location: es_location, documents: es_documents, shifts: es_shifts, directory: es_directory, listing: es_listing, intake: es_intake, reports: es_reports, talk: es_talk, easy: es_easy, outcomes: es_outcomes, switches: es_switches, usage: es_usage, hubs: es_hubs, nextStep: es_nextStep, firstRun: es_firstRun, recovery: es_recovery },
  },
  lng: device,
  fallbackLng: 'en',
  ns: [...NAMESPACES],
  defaultNS: 'common',
  interpolation: { escapeValue: false },
  initAsync: false,
});

// The page's language, for screen readers and a browser's translate offer.
const setPageLang = (lng: string) => {
  if (typeof document !== 'undefined') document.documentElement.lang = lng;
};
setPageLang(i18n.language);
i18n.on('languageChanged', setPageLang);

// A name that starts a sentence. A family with nobody in recovery yet reads "your loved one" in its place.
i18n.services.formatter?.add('cap', (value: unknown) => {
  const text = String(value ?? '');
  return text.charAt(0).toLocaleUpperCase() + text.slice(1);
});

AsyncStorage.getItem(KEY)
  .then((v) => {
    if ((v === 'en' || v === 'es') && v !== i18n.language) i18n.changeLanguage(v);
  })
  .catch(() => {});

export async function setLanguage(lang: Language): Promise<void> {
  await i18n.changeLanguage(lang);
  await AsyncStorage.setItem(KEY, lang).catch(() => {});
}

export default i18n;
