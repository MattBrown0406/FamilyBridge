import { Ionicons } from '@expo/vector-icons';
import { useAiConsent } from '@/components/AiConsent';
import { PlusUpsell, usePlus } from '@/components/PlusUpsell';
import { router, Stack } from 'expo-router';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { DocSource } from '@/components/docs/DocSource';
import { Body, Button, Card, H2, Intro, isPickable, Label, MemberPicker, Row, Screen, Section, Small } from '@/components/ui';
import { fmtWhen } from '@/lib/dates';
import { friendlyError } from '@/lib/errors';
import { apptName } from '@/lib/labels';
import { readDocument, type AftercareReading, type DocFile } from '@/lib/docAi';
import { addedCount, applyAftercare, aftercareDate, hasWeeklyTarget, importableContacts, medTimes, type Pick } from '@/lib/aftercare';
import { recoveryDefault } from '@/lib/scores';
import { useFamily } from '@/store/FamilyStore';
import { colors, space } from '@/theme';
import type { FamilyState } from '@/types';
import { ChoicePressable } from '@/components/ChoicePressable';

function CheckRow({ on, onPress, title, sub }: { on: boolean; onPress: () => void; title: string; sub?: string }) {
  return (
    <ChoicePressable accessibilityRole="checkbox" aria-checked={on} onPress={onPress} style={{ flexDirection: 'row', gap: space(3), alignItems: 'flex-start', paddingVertical: space(1.5) }}>
      <Ionicons name={on ? 'checkbox' : 'square-outline'} size={22} color={on ? colors.bridge : colors.muted} />
      <View style={{ flex: 1 }}>
        <Body>{title}</Body>
        {sub ? <Small>{sub}</Small> : null}
      </View>
    </ChoicePressable>
  );
}

/** The rows `after` added on top of `before`, less any already there. */
function newRows<T>(before: T[], after: T[], same: (a: T, b: T) => boolean): T[] {
  return [...before, ...after.slice(before.length).filter((x) => !before.some((y) => same(x, y)))];
}

/**
 * Each table saves on its own, so a refused save can leave part of a plan saved (the read back shows it). Trying again
 * adds only the rest: the same medication twice would mean two sets of reminders.
 */
function withoutSaved(before: FamilyState, after: FamilyState): FamilyState {
  return {
    ...after,
    appointments: newRows(before.appointments, after.appointments, (a, b) => a.memberId === b.memberId && a.title === b.title && a.at === b.at),
    medications: newRows(before.medications, after.medications, (a, b) => a.memberId === b.memberId && a.name === b.name && a.dose === b.dose),
    goals: newRows(before.goals, after.goals, (a, b) => a.ownerId === b.ownerId && a.title === b.title),
    careTeam: newRows(before.careTeam, after.careTeam, (a, b) => a.forMemberId === b.forMemberId && a.name === b.name),
  };
}

export default function Aftercare() {
  const ai = useAiConsent();
  const plus = usePlus();
  const { t } = useTranslation('aftercare');
  const { state, me, mode, save } = useFamily();
  const live = mode === 'synced';
  const [pickedFor, setForId] = useState(recoveryDefault(state, me.id));
  // The first render can run on demo data; once the real family loads, an id from it is no longer a choice.
  const forId = isPickable(state.members, pickedFor) ? pickedFor : recoveryDefault(state, me.id);
  // Medications can only be added for yourself or a family member without an account (as in Medications).
  const canAddMeds = !live || forId === me.id || state.members.some((m) => m.id === forId && !m.userId && !m.left);
  const forName = state.members.find((m) => m.id === forId)?.name ?? '';
  const [plan, setPlan] = useState<AftercareReading | null>(null);
  const [pick, setPick] = useState<Pick>({});
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [added, setAdded] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  // Holds off a second tap made before the re-render that disables the button.
  const inFlight = useRef(false);
  // Stays set if the person starts over and reads the same plan again: what saved is still saved.
  const refusedBefore = useRef(false);

  const read = async (input: { files?: DocFile[]; text?: string }) => {
    if (live && !plus) {
      router.push({ pathname: '/tools/subscription', params: { why: 'docs' } });
      return;
    }
    if (live && !(await ai.request())) return;
    setBusy(true);
    setErr('');
    try {
      const out = await readDocument('aftercare', input, !live);
      if (!out.readable) return setErr(t('unreadable'));
      const all: Pick = { meet: hasWeeklyTarget(out.meetingsPerWeek) };
      out.appointments.forEach((_, i) => (all[`a${i}`] = true));
      out.medications.forEach((_, i) => (all[`m${i}`] = true));
      out.goals.forEach((_, i) => (all[`g${i}`] = true));
      out.warningSigns.forEach((_, i) => (all[`w${i}`] = true));
      importableContacts(out.contacts).forEach(({ key }) => (all[key] = true));
      setPick(all);
      setPlan(out);
      setFailed(null);
    } catch (e) {
      setErr(e instanceof Error ? e.message : t('failed'));
    } finally {
      setBusy(false);
    }
  };

  const contacts = plan ? importableContacts(plan.contacts) : [];
  const toggle = (k: string) => setPick((p) => ({ ...p, [k]: !p[k] }));
  const count = Object.entries(pick).filter(([k, on]) => on && (canAddMeds || !/^m\d/.test(k))).length;

  const apply = () => {
    if (!plan || !count || inFlight.current) return;
    inFlight.current = true;
    setSaving(true);
    setFailed(null);
    setAdded(null);
    let n = 0;
    void save((s) => {
      const next = applyAftercare(s, plan, pick, forId, { setup: t('setupGoal'), setupWhy: t('setupWhy'), kind: (k) => t(`appointments:kinds.${k}`) }, canAddMeds);
      const toSave = refusedBefore.current ? withoutSaved(s, next) : next;
      n = addedCount(s, toSave);
      return toSave;
    }).then((refused) => {
      inFlight.current = false;
      setSaving(false);
      // The plan took an AI read to get: a refused save keeps it, with what was ticked, to try again.
      if (refused) {
        refusedBefore.current = true;
        return setFailed(friendlyError(refused));
      }
      refusedBefore.current = false;
      setAdded(n);
      setPlan(null);
    });
  };

  const when = (a: AftercareReading['appointments'][number]) => {
    const d = aftercareDate(a);
    if (!d) return [a.provider, a.repeats ?? t('noDate')].filter(Boolean).join(' · ');
    return [a.provider, fmtWhen(d.toISOString()), a.repeats].filter(Boolean).join(' · ');
  };

  return (
    <Screen>
      <Stack.Screen options={{ title: t('title') }} />
      <Intro icon="document-text" color={colors.bridge}>
        {t('intro')}
      </Intro>

      {added !== null ? (
        <Card tint={colors.sageSoft} style={{ gap: space(2) }}>
          <Row>
            <Ionicons name="checkmark-circle" size={22} color={colors.sage} />
            <H2 style={{ flex: 1 }}>{t('done.title', { count: added })}</H2>
          </Row>
          <Body>{t('done.body')}</Body>
          <Row style={{ flexWrap: 'wrap', gap: 8 }}>
            <Button small kind="secondary" icon="calendar" title={t('done.appointments')} onPress={() => router.push('/tools/appointments')} />
            <Button small kind="secondary" icon="flag" title={t('done.goals')} onPress={() => router.push('/tools/goals')} />
            <Button small kind="secondary" icon="medical" title={t('done.meds')} onPress={() => router.push('/tools/medications')} />
          </Row>
        </Card>
      ) : null}

      {!plan ? (
        <Section title={t('step1')}>
          <DocSource busy={busy} onFiles={(files) => read({ files })} onText={(text) => read({ text })} />
          {err ? <Small style={{ color: colors.coralDeep }}>{err}</Small> : null}
          {!live ? <Small>{t('demo')}</Small> : null}
        </Section>
      ) : (
        <>
          <Card tint={colors.bridgeSoft} style={{ gap: space(1.5) }}>
            <Label>{t('summary')}</Label>
            <Body>{plan.summary}</Body>
            <Small>{t('check')}</Small>
          </Card>
          {plan.cautions.length ? (
            <Card tint={colors.coralSoft} style={{ gap: space(1) }}>
              <Label style={{ color: colors.coralDeep }}>{t('cautions')}</Label>
              {plan.cautions.map((c) => (
                <Body key={c}>• {c}</Body>
              ))}
            </Card>
          ) : null}
          <Label>{t('forWho')}</Label>
          <MemberPicker value={forId} onChange={setForId} />

          {plan.appointments.length ? (
            <Section title={t('sections.appointments')}>
              <Card>{plan.appointments.map((a, i) => <CheckRow key={`a${i}`} on={!!pick[`a${i}`]} onPress={() => toggle(`a${i}`)} title={apptName(a, t)} sub={when(a)} />)}</Card>
              {plan.appointments.some((a) => !aftercareDate(a)) ? <Small>{t('undatedNote')}</Small> : null}
            </Section>
          ) : null}
          {plan.medications.length && canAddMeds ? (
            <Section title={t('sections.meds')}>
              <Card>{plan.medications.map((m, i) => <CheckRow key={`m${i}`} on={!!pick[`m${i}`]} onPress={() => toggle(`m${i}`)} title={`${m.name} ${m.dose}`.trim()} sub={[m.purpose, medTimes(m.times).join(', ') || t('medications:noTimes')].filter(Boolean).join(' · ')} />)}</Card>
            </Section>
          ) : plan.medications.length ? (
            <Section title={t('sections.meds')}>
              <Small>{t('medsOwnerOnly', { name: forName, list: plan.medications.map((m) => m.name).filter(Boolean).join(', ') })}</Small>
            </Section>
          ) : null}
          {hasWeeklyTarget(plan.meetingsPerWeek) ? (
            <Section title={t('sections.meetings')}>
              <Card>
                <CheckRow on={!!pick.meet} onPress={() => toggle('meet')} title={t('meetingGoal', { count: plan.meetingsPerWeek })} sub={plan.meetingTypes.join(', ')} />
              </Card>
            </Section>
          ) : null}
          {plan.goals.length ? (
            <Section title={t('sections.goals')}>
              <Card>{plan.goals.map((g, i) => <CheckRow key={`g${i}`} on={!!pick[`g${i}`]} onPress={() => toggle(`g${i}`)} title={g.title} sub={g.steps.join(' → ')} />)}</Card>
            </Section>
          ) : null}
          {plan.warningSigns.length ? (
            <Section title={t('sections.warning')}>
              <Card>{plan.warningSigns.map((w, i) => <CheckRow key={`w${i}`} on={!!pick[`w${i}`]} onPress={() => toggle(`w${i}`)} title={w} />)}</Card>
            </Section>
          ) : null}
          {contacts.length ? (
            <Section title={t('sections.contacts')}>
              <Card>{contacts.map(({ key, contact: c }) => <CheckRow key={key} on={!!pick[key]} onPress={() => toggle(key)} title={c.name} sub={[c.role, c.phone].filter(Boolean).join(' · ')} />)}</Card>
            </Section>
          ) : null}

          {failed ? <Small style={{ color: colors.coralDeep }}>{failed}</Small> : null}
          <Button title={saving ? t('common:actions.oneMoment') : t('apply', { count })} icon="add-circle" disabled={!count || saving} onPress={apply} />
          <Button kind="ghost" title={t('startOver')} disabled={saving} onPress={() => setPlan(null)} />
        </>
      )}
      <Small>{t('privacy')}</Small>
    </Screen>
  );
}
