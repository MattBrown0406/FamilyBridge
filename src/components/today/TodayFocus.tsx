import { Ionicons } from '@expo/vector-icons';
import { router, useFocusEffect, type Href } from 'expo-router';
import { type ReactNode, useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useFirstStep } from '@/components/FirstStepCard';
import { NextStepCard, type StepView } from '@/components/today/NextStepCard';
import { useCareTodos } from '@/components/today/useCareTodos';
import { type IconName, Section, Small } from '@/components/ui';
import { readChatSeen, unreadCount } from '@/lib/chatSeen';
import { looksLikeCrisis } from '@/lib/coach';
import { dayKey } from '@/lib/dayKeys';
import { useFeature } from '@/lib/featureSwitches';
import { DEFAULT_FINANCE_RULES } from '@/lib/financeRules';
import { readFirstRun, typedWithinADay, type FirstRun } from '@/lib/firstRun';
import { checkInCrisisKey, isCrisisStep, nextStep, rankSteps, type NextStep, type NextStepFacts, type PlanSection, type StepKind } from '@/lib/nextStep';
import { kitStatus } from '@/lib/safety';
import { canManageFamily } from '@/lib/scores';
import { putAside as keepAside, readAside } from '@/lib/stepAside';
import { useFamily } from '@/store/FamilyStore';
import { colors, radius, space } from '@/theme';
import type { FamilyState } from '@/types';

/** One of Today's to-dos, with the kind the next step ranks it by. */
export interface TodayTodo {
  key: string;
  kind: StepKind;
  icon: IconName;
  color: string;
  title: string;
  sub: string;
  href: Href;
}

/** How long a Family Insights read's safety warning stays Today's safety step (reads come about once a week). */
export const INSIGHT_SAFETY_MS = 7 * 864e5;

/** How many of the other to-dos show before "Show more". */
const ALSO_SHOWN = 4;

const PLAN_ICON: Record<PlanSection, IconName> = { pact: 'ribbon', boundaries: 'shield-checkmark', money: 'wallet', relapse: 'git-branch', trust: 'trending-up' };
const REST_ICON: Partial<Record<StepKind, IconName>> = { restPractice: 'chatbubbles', restLetter: 'mail', restWin: 'trophy', restProgress: 'stats-chart' };

/** The starting money rules, unchanged (nothing records an explicit save). */
const startingRules = (r: FamilyState['financeRules']) =>
  r.monthlyCap === DEFAULT_FINANCE_RULES.monthlyCap && r.noCash === DEFAULT_FINANCE_RULES.noCash && r.requireReceipt === DEFAULT_FINANCE_RULES.requireReceipt && r.approvalsNeeded === DEFAULT_FINANCE_RULES.approvalsNeeded;

/**
 * Today's focus (7.0): ONE next step (src/lib/nextStep.ts picks it), then whatever Today puts beside it (the Coach's
 * front door, "What's going on"), then everything else that is waiting, in the same order, as a compact "Also today".
 */
export function TodayFocus({ todos: own, helper, hold, children }: { todos: TodayTodo[]; helper: boolean; hold: boolean; children?: ReactNode }) {
  const { t } = useTranslation('nextStep');
  const { t: ta } = useTranslation('auth');
  const { state, me, mode } = useFamily();
  // Switch one_next_step off: Today lists everything waiting, as before 7.0.
  const one = useFeature('one_next_step');
  // The care team's recommended next step, new message and tasks are to-dos too (no card of their own on Today).
  const todos = [...own, ...useCareTodos()];
  // A new family's first step (FirstStepCard's rules): Today's next step while it applies and nothing more urgent waits.
  const first = useFirstStep(helper, hold);
  // Steps put aside, kept with the family they were put aside in: another family open starts with none.
  const [aside, setAside] = useState<{ familyId: string | undefined; keys: string[] }>({ familyId: state.familyId, keys: [] });
  // The family and day whose kept "Not now" and "I'm okay" answers have been read from the phone (null: not yet).
  const [asideRead, setAsideRead] = useState<string | null>(null);
  const [seenAt, setSeenAt] = useState<string | null>(null);
  const [run, setRun] = useState<FirstRun | null>(null);
  const [all, setAll] = useState(false);
  const familyId = state.familyId;
  const skip = aside.familyId === familyId ? aside.keys : [];
  const today = dayKey();
  useFocusEffect(
    useCallback(() => {
      let live = true;
      void readChatSeen(familyId, me.id).then((v) => live && setSeenAt(v));
      void readFirstRun(familyId, me.userId).then((r) => live && setRun(r));
      // "Not now" lasts the rest of the day on this phone.
      void readAside(familyId, today).then((k) => {
        if (!live) return;
        setAside((a) => ({ familyId, keys: [...new Set([...(a.familyId === familyId ? a.keys : []), ...k])] }));
        setAsideRead(`${familyId ?? ''}|${today}`);
      });
      return () => {
        live = false;
      };
    }, [familyId, me.id, me.userId, today]),
  );

  const now = Date.now();
  // Words that look like an emergency, typed by this person today: to the Coach or at sign-up. Never put aside.
  const crisisWords =
    // The word check, or the AI check's mark on the question (it said emergency).
    state.coach.some((m) => m.from === 'me' && typedWithinADay(m.at, now) && (m.crisis || looksLikeCrisis(m.text))) ||
    (!!run?.text && typedWithinADay(run.at, now) && looksLikeCrisis(run.text));
  // Or in their own check-in note today (the crisis card on that screen is gone once it is left). A check-in note is a
  // journal, and the word check is wide on purpose ("a year ago he overdosed, and I'm grateful" reads as an emergency),
  // so this one has an "I'm okay": remembered for this note as it reads now, with the steps put aside (`skip`). A note
  // edited to say something else is read again. Yesterday's note doesn't count: it can no longer be edited.
  // Not before the phone's kept answers are read: a note already answered must not flash "Get help now" each time
  // Today opens (the help on the check-in screen itself came up at once, when the note was saved).
  const checkInCrisis = asideRead === `${familyId ?? ''}|${today}` ? checkInCrisisKey(state.checkIns ?? [], me.id, today, looksLikeCrisis, skip) : null;
  const meeting = state.nextFamilyMeeting ? Date.parse(state.nextFamilyMeeting) : NaN;
  // A safety warning in the latest Family Insights read (helpers, while Insights is on) is a safety step for a week.
  const read = state.insightsEnabled ? state.insights?.[0] : undefined;
  const readAt = read ? Date.parse(read.createdAt) : NaN;
  const insightSafety = helper && !!read?.data?.safety && Number.isFinite(readAt) && now - readAt < INSIGHT_SAFETY_MS;
  const rp = state.relapsePlan;
  const facts: NextStepFacts = {
    role: me.role,
    stage: state.stage,
    helper,
    canManage: canManageFamily(me, state.members, mode === 'demo'),
    // The pure ranking keeps a plain path; navigation uses the to-do's own href (start(), below), which may be an object.
    todos: todos.map((x) => ({ key: x.key, kind: x.kind, href: typeof x.href === 'string' ? x.href : x.href.pathname })),
    crisisWords,
    checkInCrisis,
    insightSafety,
    naloxoneReady: state.naloxoneKits.some((k) => kitStatus(k) !== 'expired'),
    unreadChat: unreadCount(state.chat, me.id, seenAt),
    meetingSoon: Number.isFinite(meeting) && meeting >= now && meeting - now <= 864e5,
    firstStep: first ? { key: first.step.key, href: first.step.href } : null,
    plan: helper
      ? {
          pact: state.pacts.length > 0,
          boundaries: state.boundaries.length,
          relapsePlan: (rp?.warningSigns.length ?? 0) + (rp?.steps.length ?? 0) > 0,
          trustSteps: (state.trustSteps ?? []).length,
          moneyRulesSet: !startingRules(state.financeRules),
        }
      : undefined,
    skip,
  };
  const step = nextStep(facts);
  // Everything else waiting (a step put aside with "Not now" included), in the same order.
  const others = rankSteps({ ...facts, skip: [] }).filter((s) => s.key !== step.key);
  const byKey = new Map(todos.map((x) => [x.key, x]));

  const view = (s: NextStep): StepView => {
    const todo = s.todoKey ? byKey.get(s.todoKey) : undefined;
    if (todo) return { icon: todo.icon, color: todo.color, title: todo.title, sub: todo.sub };
    switch (s.kind) {
      case 'crisisWords':
        return { icon: 'warning', color: colors.coral, title: t('steps.crisisWords.title'), sub: t('steps.crisisWords.sub') };
      case 'insightSafety':
        return { icon: 'warning', color: colors.coral, title: t('steps.insightSafety.title'), sub: read?.data?.safety ?? undefined };
      case 'unreadChat':
        return { icon: 'chatbubbles', color: colors.bridge, title: t('steps.unreadChat.title', { count: s.count ?? 0 }), sub: t('steps.unreadChat.sub') };
      case 'meetingSoon':
        return { icon: 'people-circle', color: colors.plum, title: t('steps.meetingSoon.title'), sub: t('steps.meetingSoon.sub') };
      case 'firstStep':
        return first
          ? { icon: first.step.icon, color: colors.bridge, title: ta(`firstStep.steps.${first.step.key}.title`), sub: ta(`firstStep.steps.${first.step.key}.sub`) }
          : { icon: 'sparkles', color: colors.bridge, title: ta('firstStep.label') };
      case 'planGap':
        return { icon: PLAN_ICON[s.section ?? 'pact'], color: colors.plum, title: t(`steps.planGap.${s.section}.title`), sub: t(`steps.planGap.${s.section}.sub`) };
      default:
        return { icon: REST_ICON[s.kind] ?? 'sparkles', color: colors.sage, title: t(`steps.${s.kind}.title`), sub: t(`steps.${s.kind}.sub`) };
    }
  };
  const start = (s: NextStep) => {
    if (s.kind === 'firstStep' && first) return first.start();
    // A to-do's own href (a lesson's, a practice's page with its tab): an object stays an object.
    const todo = s.todoKey ? byKey.get(s.todoKey) : undefined;
    router.push(todo ? todo.href : (s.href as Href));
  };
  const putAside = (s: NextStep) => {
    // The first step is put away as its own card always did (for good); anything else for the rest of today.
    if (s.kind === 'firstStep' && first) return first.done();
    // A safety step is never put aside (the card has no "Not now" for one).
    if (isCrisisStep(s)) return;
    setAside((a) => ({ familyId, keys: [...(a.familyId === familyId ? a.keys : []), s.key] }));
    void keepAside(familyId, today, s.key);
  };
  // "I'm okay", for the safety step that comes from today's check-in note alone (the only one with an okKey): remembered
  // on this phone for the rest of today, which is as long as that note counts. It leaves the list below too.
  const imOkay = (s: NextStep) => {
    const key = s.okKey;
    if (!key) return;
    setAside((a) => ({ familyId, keys: [...(a.familyId === familyId ? a.keys : []), key] }));
    void keepAside(familyId, today, key);
  };

  // Without the one next step: every step waiting is in the list (the first one too), as Today listed them before.
  const listed = one ? others : rankSteps({ ...facts, skip: [] });
  const shown = all ? listed : listed.slice(0, ALSO_SHOWN);
  return (
    <>
      {one ? <NextStepCard step={step} view={view(step)} onStart={() => start(step)} onSkip={() => putAside(step)} onOk={() => imOkay(step)} /> : null}
      {children}
      <Section title={one ? t('also.title') : t('today:forYou', { n: listed.length })}>
        {helper ? (
          <Pressable accessibilityRole="button" onPress={() => router.push('/tools/right-now')} style={({ pressed }) => [styles.row, { borderColor: `${colors.coral}55`, backgroundColor: colors.coralSoft, opacity: pressed ? 0.75 : 1 }]}>
            <Ionicons name="flash" size={18} color={colors.coral} />
            <Text style={[styles.rowTitle, { color: colors.coralDeep }]}>{t('also.rightNow')}</Text>
            <Ionicons name="chevron-forward" size={16} color={colors.coral} />
          </Pressable>
        ) : null}
        {listed.length === 0 ? <Small>{t('also.none')}</Small> : null}
        {shown.map((s) => {
          const v = view(s);
          const row = (
            <Pressable key={s.key} accessibilityRole="button" accessibilityHint={v.sub} onPress={() => start(s)} style={({ pressed }) => [styles.row, { opacity: pressed ? 0.75 : 1 }]}>
              <View style={[styles.icon, { backgroundColor: `${v.color}1F` }]}>
                <Ionicons name={v.icon} size={16} color={v.color} />
              </View>
              <Text style={styles.rowTitle} numberOfLines={2}>{v.title}</Text>
              <Ionicons name="chevron-forward" size={16} color={colors.muted} />
            </Pressable>
          );
          // With the one next step switched off there is no card: the check-in note's "I'm okay" sits under its row.
          return s.okKey ? (
            <View key={s.key} style={{ gap: space(1) }}>
              {row}
              <Pressable accessibilityRole="button" onPress={() => imOkay(s)} style={{ alignSelf: 'flex-start', paddingVertical: space(1.5) }}>
                <Text style={{ color: colors.bridgeDeep, fontWeight: '700' }}>{t('imOkay')}</Text>
              </Pressable>
            </View>
          ) : row;
        })}
        {listed.length > ALSO_SHOWN ? (
          <Pressable accessibilityRole="button" aria-expanded={all} onPress={() => setAll((x) => !x)} style={{ alignSelf: 'flex-start', paddingVertical: space(1.5) }}>
            <Text style={{ color: colors.bridgeDeep, fontWeight: '700' }}>{all ? t('also.less') : t('also.more', { count: listed.length - ALSO_SHOWN })}</Text>
          </Pressable>
        ) : null}
      </Section>
    </>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: space(3), backgroundColor: colors.card, borderRadius: radius.md, borderWidth: 1, borderColor: colors.line, paddingHorizontal: space(3), paddingVertical: space(2.5) },
  icon: { width: 30, height: 30, borderRadius: 9, alignItems: 'center', justifyContent: 'center' },
  rowTitle: { flex: 1, fontWeight: '700', color: colors.ink, fontSize: 14 },
});
