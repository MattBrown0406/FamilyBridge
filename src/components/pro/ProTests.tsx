import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Switch, View } from 'react-native';
import { ConfirmButton } from '@/components/ConfirmButton';
import { Body, Button, Card, Chips, Field, H2, Intro, Label, MultiChips, Pill, Row, Section, Sheet, Small } from '@/components/ui';
import { addDays, dayKey, fmtDay } from '@/lib/dates';
import { LIMITS, limitTyped } from '@/lib/limits';
import { negativeStreak, newestFirst, practiceCanCorrect, RESULT_COLOR, SUBSTANCES, testLogger } from '@/lib/drugTests';
import { recoveryMemberIds } from '@/lib/scores';
import { uid } from '@/lib/id';
import { usePro } from '@/store/ProStore';
import type { CaseRow } from '@/store/useCaseload';
import { colors, space } from '@/theme';
import type { DrugTest, TestKind, TestResult } from '@/types';

const KINDS: readonly TestKind[] = ['urine', 'saliva', 'breath', 'hair', 'blood', 'patch'];
const RESULTS: readonly TestResult[] = ['negative', 'positive', 'dilute', 'missed', 'refused', 'pending'];

/** A practice's view of a family's drug tests, and logging its own program screens. */
export function ProTests({ row }: { row: CaseRow }) {
  const { t } = useTranslation('tests');
  const { t: tp } = useTranslation('pro');
  const { pro, update, staffName } = usePro();
  const f = row.c.family;
  const lo = row.lovedOne;
  // A program test goes to the person in recovery only while they're in the family (not a removed row).
  const logFor = lo && !lo.left ? lo : undefined;
  const [open, setOpen] = useState(false);
  const [day, setDay] = useState(dayKey());
  const [kind, setKind] = useState<TestKind>('urine');
  const [result, setResult] = useState<TestResult>('negative');
  const [subs, setSubs] = useState<string[]>([]);
  const [observed, setObserved] = useState(true);
  const [note, setNote] = useState('');
  // The test being corrected (any logged at this practice, also by a team member removed since), or null for a new one.
  const [editing, setEditing] = useState<DrugTest | null>(null);
  // The kind and observed choice of the last new test: a correction fills the sheet with its test's own, and a new
  // test afterwards starts again from these, not from the corrected test.
  const lastNew = useRef<{ kind: TestKind; observed: boolean }>({ kind: 'urine', observed: true });
  // Removed from the family while the sheet is open: close it (Save would have nobody to log the test for).
  useEffect(() => {
    if (!logFor && !editing) setOpen(false);
  }, [logFor, editing]);
  // A result saved here waits for the practice's store: refused (and rolled back), the sheet stays with a note.
  const [saving, setSaving] = useState(false);
  // 'gone': the result being corrected was removed on another device, so nothing was saved.
  const [saveFailed, setSaveFailed] = useState<false | 'refused' | 'gone'>(false);

  // Every hook is above this: the family can turn test sharing off and on while the tab is open.
  if (!row.c.link.scopes.tests) return <Intro icon="lock-closed">{tp('testsNotShared')}</Intro>;
  const tests = [...(f.drugTests ?? [])].sort(newestFirst);
  // Stats are the person in recovery's, across a rejoin (as on the family's screen and in the caseload signal).
  const ids = recoveryMemberIds(f);
  const theirs = tests.filter((x) => ids.includes(x.memberId));
  // The last 7 days, plus the chosen day and the corrected test's own day when older (as on the family's screen), so
  // it shows as chosen and can be picked again after trying another.
  const lastWeek = [0, 1, 2, 3, 4, 5, 6].map((n) => dayKey(addDays(new Date(), -n)));
  const days = [...new Set([...lastWeek, day, ...(editing ? [editing.day] : [])])].sort().reverse();
  const who = (x: DrugTest) => {
    const l = testLogger(x, staffName, (id) => f.members.find((m) => m.id === id)?.name || undefined, pro?.org.id);
    return l.by === 'lab' ? t('by.lab', { lab: t('by.partnerLab') })
      : l.by === 'staff' ? l.name
      : l.by === 'formerStaff' ? t('common:formerStaff')
      : l.by === 'otherPro' ? tp('chat.otherPractice')
      : l.by === 'member' ? t('by.member', { name: l.name })
      : t('by.program');
  };

  const canCorrect = (x: DrugTest) => practiceCanCorrect(x, pro?.org.id, pro?.meId);
  const onCase = (fn: (tests: DrugTest[]) => DrugTest[]) =>
    update((s) => ({ ...s, cases: s.cases.map((c) => (c.link.id === row.c.link.id ? { ...c, family: { ...c.family, drugTests: fn(c.family.drugTests ?? []) } } : c)) }));
  const startCorrect = (x: DrugTest) => {
    setEditing(x);
    setDay(x.day);
    setKind(x.kind);
    setResult(x.result);
    setSubs(x.substances);
    setObserved(x.observed);
    setNote(x.note ?? '');
    setOpen(true);
  };
  const startNew = () => {
    setEditing(null);
    setDay(dayKey());
    setKind(lastNew.current.kind);
    setObserved(lastNew.current.observed);
    setSubs([]);
    setNote('');
    setResult('negative');
    setOpen(true);
  };
  const remove = (x: DrugTest) => onCase((tests) => tests.filter((y) => y.id !== x.id));

  const save = async () => {
    if (!pro || saving) return;
    const fields = { day, kind, result, substances: result === 'positive' ? subs : [], observed, note: note.trim() || undefined };
    let write: ReturnType<typeof onCase>;
    let gone = false;
    if (editing) {
      // Who logged it and for whom stay as they are; only the result's own fields change.
      const id = editing.id;
      gone = true; // stays true if this family's file is gone too
      write = onCase((tests) => {
        gone = !tests.some((y) => y.id === id);
        return gone ? tests : tests.map((y) => (y.id === id ? { ...y, ...fields } : y));
      });
    } else {
      if (!logFor) return;
      const x: DrugTest = { id: uid(), memberId: logFor.id, source: 'program', ...fields, loggedByStaffId: pro.meId, createdAt: new Date().toISOString() };
      write = onCase((tests) => [...tests, x]);
      lastNew.current = { kind, observed };
    }
    setSaving(true);
    setSaveFailed(false);
    const out = await write;
    setSaving(false);
    if (out === 'refused') return setSaveFailed('refused');
    // The sheet stays open with the correction and says it was removed elsewhere.
    if (gone) return setSaveFailed('gone');
    setOpen(false);
    setEditing(null);
    setSubs([]);
    setNote('');
    setResult('negative');
  };

  return (
    <View style={{ gap: space(4) }}>
      <Row style={{ flexWrap: 'wrap', gap: 8 }}>
        <Pill text={t('stats.streak') + `: ${negativeStreak(theirs)}`} color={colors.sage} icon="checkmark-done" />
        <Pill text={t('stats.month') + `: ${theirs.filter((x) => x.day >= dayKey(addDays(new Date(), -30))).length}`} color={colors.bridge} icon="calendar" />
      </Row>
      {logFor ? <Button title={tp('logProgramTest', { name: logFor.name })} icon="add" onPress={startNew} /> : null}
      {(f.labKits ?? []).filter((k) => k.status !== 'resulted').map((k) => (
        <Card key={k.id} style={{ gap: 2 }}>
          <Row style={{ justifyContent: 'space-between' }}>
            <Body>{t('kits.kit', { code: k.kitCode })}</Body>
            <Pill text={t(`kits.status.${k.status}`)} color={colors.bridge} />
          </Row>
        </Card>
      ))}
      <Section title={t('history')}>
        {/* The family's own empty line speaks to the family; staff get theirs. */}
        {tests.length === 0 ? <Small>{tp('testsEmpty')}</Small> : null}
        {tests.map((x) => (
          <Card key={x.id} style={{ gap: space(1.5) }}>
            <Row style={{ justifyContent: 'space-between', alignItems: 'flex-start' }}>
              <View style={{ flex: 1 }}>
                <H2 style={{ fontSize: 15 }}>{t('card.title', { kind: t(`kinds.${x.kind}`), day: fmtDay(x.day) })}</H2>
                <Small>
                  {t(`sources.${x.source}`)} · {x.observed ? t('card.observed') : t('card.unobserved')} · {who(x)}
                </Small>
              </View>
              <Pill text={t(`results.${x.result}`)} color={RESULT_COLOR[x.result]} icon={x.labId || x.externalRef ? 'shield-checkmark' : undefined} />
            </Row>
            {x.substances.length ? <Small style={{ color: colors.coralDeep }}>{t('card.positiveFor', { list: x.substances.map((s) => t(`substances.${s}`)).join(', ') })}</Small> : null}
            {x.note ? <Small style={{ color: colors.ink }}>{x.note}</Small> : null}
            {canCorrect(x) ? (
              <Row style={{ gap: 8 }}>
                <Button small kind="secondary" icon="create-outline" title={tp('correctTest')} onPress={() => startCorrect(x)} />
                <ConfirmButton icon="trash-outline" title={tp('removeTest')} message={tp('removeTestConfirm')} onConfirm={() => remove(x)} />
              </Row>
            ) : null}
          </Card>
        ))}
      </Section>

      <Sheet visible={open && (!!editing || !!logFor)} onClose={() => { setOpen(false); setEditing(null); setSaveFailed(false); }} title={editing ? tp('correctTestTitle') : tp('logProgramTest', { name: logFor?.name ?? '' })}>
        <Label>{t('sheet.day')}</Label>
        <Chips options={days} value={day} onChange={setDay} labels={Object.fromEntries(days.map((d) => [d, fmtDay(d)]))} />
        <Label>{t('sheet.kind')}</Label>
        <Chips options={KINDS} value={kind} onChange={setKind} labels={Object.fromEntries(KINDS.map((k) => [k, t(`kinds.${k}`)]))} />
        <Label>{t('sheet.result')}</Label>
        <Chips options={RESULTS} value={result} onChange={setResult} labels={Object.fromEntries(RESULTS.map((k) => [k, t(`results.${k}`)]))} />
        {result === 'positive' ? (
          <MultiChips options={SUBSTANCES} values={subs} onToggle={(v) => setSubs((xs) => (xs.includes(v) ? xs.filter((y) => y !== v) : [...xs, v]))} labels={Object.fromEntries(SUBSTANCES.map((k) => [k, t(`substances.${k}`)]))} />
        ) : null}
        <Row>
          <Body style={{ flex: 1 }}>{t('sheet.observed')}</Body>
          <Switch value={observed} onValueChange={setObserved} accessibilityLabel={t('sheet.observed')} />
        </Row>
        <Field label={t('sheet.note')} value={note} onChangeText={(v) => setNote(limitTyped(note, v, LIMITS.testNote))} />
        <Small>{tp('programTestNote')}</Small>
        {saveFailed ? <Small style={{ color: colors.coralDeep }}>{saveFailed === 'gone' ? t('common:errors.changedElsewhere') : tp('notSaved')}</Small> : null}
        <Button title={saving ? t('common:actions.oneMoment') : tp('saveResult')} disabled={saving} onPress={save} />
      </Sheet>
    </View>
  );
}
