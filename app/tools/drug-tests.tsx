import { Stack, router } from 'expo-router';
import { useAiConsent } from '@/components/AiConsent';
import { PlusUpsell, usePlus } from '@/components/PlusUpsell';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Linking, Switch, View } from 'react-native';
import { DocSource } from '@/components/docs/DocSource';
import { ConfirmButton } from '@/components/ConfirmButton';
import { Avatar, Body, Button, Card, Chips, Empty, Field, H2, Intro, isPickable, Label, MemberPicker, MultiChips, Pill, Row, Screen, Section, Sheet, Small, Stat, TextCol } from '@/components/ui';
import { labDay } from '@/lib/aftercare';
import { addDays, dayKey, fmtDay, relTime } from '@/lib/dates';
import { friendlyError } from '@/lib/errors';
import { readDocument, type DocFile, type LabReading } from '@/lib/docAi';
import { uid } from '@/lib/id';
import { canManageFamily, recoveryDefault, recoveryMember, recoveryMemberIds } from '@/lib/scores';
import { supabase } from '@/lib/supabase';
import { useFamily } from '@/store/FamilyStore';
import { LIMITS, limitTyped } from '@/lib/limits';
import { withNewRow } from '@/lib/newRow';
import { familyLoggerGone, kitRemovable, negativeStreak, newestFirst, RESULT_COLOR, SUBSTANCES } from '@/lib/drugTests';
import { colors, space } from '@/theme';
import type { DrugTest, LabKit, TestKind, TestResult, TestSource } from '@/types';

const KINDS: readonly TestKind[] = ['urine', 'saliva', 'breath', 'hair', 'blood', 'patch'];
const SOURCES: readonly TestSource[] = ['home', 'lab', 'program'];
const RESULTS: readonly TestResult[] = ['negative', 'positive', 'dilute', 'missed', 'refused', 'pending'];
const DAYS_BACK = [0, 1, 2, 3, 4, 5, 6];
export default function DrugTests() {
  const ai = useAiConsent();
  const plus = usePlus();
  const { t } = useTranslation('tests');
  const { state, me, member, update, save: saveEdit, mode, refresh } = useFamily();
  const live = mode === 'synced';
  const r = recoveryMember(state);
  const [open, setOpen] = useState(false);
  // Reading a lab report is the first step of the same sheet: on iOS a second modal can't open while the first goes away.
  const [scanStep, setScanStep] = useState(false);
  const [kitOpen, setKitOpen] = useState(false);
  // A kit registration on its way: a second tap waits for it (and its reload), so it can't call this person's own
  // kit "already registered" or wipe a code typed meanwhile. The ref also holds off a tap made before the re-render.
  const [kitBusy, setKitBusy] = useState(false);
  const kitSaving = useRef(false);
  const [pickedWho, setWho] = useState(recoveryDefault(state, me.id));
  const [day, setDay] = useState(dayKey());
  const [kind, setKind] = useState<TestKind>('urine');
  const [source, setSource] = useState<TestSource>('home');
  const [result, setResult] = useState<TestResult>('negative');
  const [subs, setSubs] = useState<string[]>([]);
  const [observed, setObserved] = useState(true);
  const [note, setNote] = useState('');
  const [reading, setReading] = useState<LabReading | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState('');
  const [kitCode, setKitCode] = useState('');
  const [pickedLab, setKitLab] = useState(state.labs?.[0]?.id ?? '');
  const [kitErr, setKitErr] = useState('');
  const [kitRemoveFailed, setKitRemoveFailed] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  // Holds off a second tap made before the re-render that disables the button.
  const inFlight = useRef(false);
  // One id across tries: a save can land and lose its answer, and trying again must not add a second row.
  const newId = useRef<string | null>(null);

  const tests = [...(state.drugTests ?? [])].sort(newestFirst);
  // Their stats span their rows across a remove-and-rejoin (never another person's); new tests default to the current row.
  const rIds = recoveryMemberIds(state);
  const today = dayKey();
  const forR = tests.filter((x) => x.day <= today && (!r || rIds.includes(x.memberId)));
  const last = forR[0];
  const since30 = dayKey(addDays(new Date(), -29));
  const count30 = forR.filter((x) => x.day >= since30).length;
  const streak = negativeStreak(forR);
  const labs = state.labs ?? [];
  // The first render can run on demo data; once the real family loads, its ids are no longer a choice.
  const who = isPickable(state.members, pickedWho) ? pickedWho : recoveryDefault(state, me.id);
  const kitLab = labs.some((l) => l.id === pickedLab) ? pickedLab : labs[0]?.id ?? '';
  const kits = (state.labKits ?? []).filter((k) => k.status !== 'resulted');

  const dayOptions = [...new Set([...DAYS_BACK.map((n) => dayKey(addDays(new Date(), -n))), day])].sort().reverse();
  const dayLabels = Object.fromEntries(dayOptions.map((d, i) => [d, i === 0 && d === dayKey() ? t('common:time.today') : fmtDay(d)]));

  const reset = () => {
    setDay(dayKey());
    setKind('urine');
    setSource('home');
    setResult('negative');
    setSubs([]);
    setObserved(true);
    setNote('');
    setReading(null);
    newId.current = null;
  };

  const save = () => {
    if (inFlight.current) return;
    inFlight.current = true;
    setSaving(true);
    setFailed(null);
    const x: DrugTest = { id: (newId.current ??= uid()), memberId: who, day, kind, source, result, substances: result === 'positive' ? subs : [], observed, note: note.trim() || undefined, loggedByMemberId: me.id, createdAt: new Date().toISOString() };
    // The sheet stays until the answer: a refused save keeps what was entered and says why.
    void saveEdit((s) => {
      const drugTests = withNewRow(s.drugTests ?? [], x, { keep: ['createdAt'] });
      return drugTests === s.drugTests ? s : { ...s, drugTests };
    }).then((refused) => {
      inFlight.current = false;
      setSaving(false);
      if (refused) return setFailed(friendlyError(refused));
      setOpen(false);
      reset();
    });
  };

  const remove = (id: string) => update((s) => ({ ...s, drugTests: (s.drugTests ?? []).filter((x) => x.id !== id) }));

  // Asked before the sheet opens: the upgrade screen would be behind it, and iOS won't show the consent sheet over it.
  const startScan = async () => {
    if (live && !plus) {
      router.push({ pathname: '/tools/subscription', params: { why: 'docs' } });
      return;
    }
    if (live && !(await ai.request())) return;
    reset();
    setErr('');
    setScanStep(true);
    setOpen(true);
  };

  const scan = async (input: { files?: DocFile[]; text?: string }) => {
    setBusy(true);
    setErr('');
    try {
      const out = await readDocument('lab', input, !live);
      if (!out.readable) {
        setErr(t('scan.unreadable'));
        return;
      }
      setReading(out);
      // AI-read dates are untrusted: only a real calendar day, and not one in the future.
      const read = labDay(out.day);
      if (read) setDay(read);
      if (out.kind !== 'unknown') setKind(out.kind);
      // A result the AI couldn't read is left to the person, not the form's default "Negative" (which adds to the streak).
      setResult(out.result === 'unknown' ? 'pending' : out.result);
      // A scan says nothing about whether anyone watched the test.
      setObserved(false);
      setSubs(out.substances.filter((x) => (SUBSTANCES as readonly string[]).includes(x)));
      setSource('lab');
      setNote(out.lab ?? '');
      setScanStep(false);
    } catch (e) {
      setErr(e instanceof Error ? e.message : t('scan.failed'));
    } finally {
      setBusy(false);
    }
  };

  const registerKit = async () => {
    if (kitSaving.current) return;
    const code = kitCode.trim().toUpperCase();
    setKitErr('');
    if (!/^[A-Z0-9-]{4,40}$/.test(code) || !kitLab) return setKitErr(t('kits.badCode'));
    kitSaving.current = true;
    setKitBusy(true);
    try {
      if (live && supabase && state.familyId) {
        const { error } = await supabase.rpc('register_lab_kit', { p_family: state.familyId, p_member: who, p_lab: kitLab, p_code: code });
        // The server gives one answer for a code that's taken and one that isn't valid (so codes can't be probed), and
        // says when the family or this account has registered as many kits as it may for now.
        if (error) return setKitErr(/kit_limit/.test(error.message) ? t('kits.limit') : /kit not accepted|already/.test(error.message) ? t('kits.notAccepted') : t('kits.failed'));
        // Registered: a reload that fails (offline) doesn't make it a failure.
        await refresh().catch(() => {});
      } else {
        const k: LabKit = { id: uid(), memberId: who, labId: kitLab, kitCode: code, status: 'registered', statusAt: new Date().toISOString(), registeredBy: me.id };
        update((s) => ({ ...s, labKits: [k, ...(s.labKits ?? [])] }));
      }
      setKitCode('');
      setKitOpen(false);
    } catch {
      setKitErr(t('kits.failed'));
    } finally {
      kitSaving.current = false;
      setKitBusy(false);
    }
  };

  const demo = mode === 'demo';
  const whoLogged = (x: DrugTest) =>
    familyLoggerGone(x, state.members, demo) ? t('common:formerMember')
    : x.labId || x.externalRef ? t('by.lab', { lab: labs.find((l) => l.id === x.labId)?.name ?? t('by.partnerLab') }) : x.loggedByStaffId || x.loggedByOrgId ? t('by.professional') : x.loggedByMemberId ? t('by.member', { name: member(x.loggedByMemberId)?.name ?? '' }) : t('by.program');

  const card = (x: DrugTest) => {
    const p = member(x.memberId);
    const mine = !!x.loggedByMemberId && x.loggedByMemberId === me.id && !x.labId && !x.externalRef;
    // A family approver can remove a test whose logger is gone (left, or deleted), so it doesn't stay forever.
    const canDelete = mine || (familyLoggerGone(x, state.members, demo) && canManageFamily(me, state.members, demo));
    return (
      <Card key={x.id} style={{ gap: space(2) }}>
        <Row wrap style={{ justifyContent: 'space-between', alignItems: 'flex-start' }}>
          <TextCol row>
            <Avatar member={p} />
            <View style={{ flex: 1 }}>
              <H2 style={{ fontSize: 15 }}>{t('card.title', { kind: t(`kinds.${x.kind}`), day: fmtDay(x.day) })}</H2>
              <Small>
                {p?.name} · {t(`sources.${x.source}`)} · {x.observed ? t('card.observed') : t('card.unobserved')}
              </Small>
            </View>
          </TextCol>
          <Pill text={t(`results.${x.result}`)} color={RESULT_COLOR[x.result]} icon={x.labId || x.externalRef ? 'shield-checkmark' : undefined} />
        </Row>
        {x.substances.length ? <Small style={{ color: colors.coralDeep }}>{t('card.positiveFor', { list: x.substances.map((s) => t(`substances.${s}`)).join(', ') })}</Small> : null}
        {x.note ? <Small style={{ color: colors.ink }}>{x.note}</Small> : null}
        {/* Wraps: Delete's question is long, and on one line it runs off the card. */}
        <Row style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
          <Small style={{ flexGrow: 1, flexShrink: 1 }}>{whoLogged(x)}</Small>
          <Row style={{ gap: 4, flexWrap: 'wrap', flexShrink: 1 }}>
            {x.reportUrl ? <Button small kind="ghost" icon="document-text" title={t('card.report')} onPress={() => Linking.openURL(x.reportUrl as string)} /> : null}
            {canDelete ? <ConfirmButton icon="trash-outline" title={t('common:actions.delete')} message={t('deleteConfirm')} onConfirm={() => remove(x.id)} /> : null}
          </Row>
        </Row>
      </Card>
    );
  };

  // A kit the lab hasn't started on can be taken back (a code typed wrong, a kit never sent): by whoever registered it,
  // or a parent or partner once that person is gone. The lab's own steps are never undone here.
  const removeKit = async (k: LabKit) => {
    setKitRemoveFailed(null);
    if (!live || !supabase) return update((s) => ({ ...s, labKits: (s.labKits ?? []).filter((x) => x.id !== k.id) }));
    // A delete the policy refuses (the lab moved it on meanwhile) removes no row and answers no error: read back.
    const { data, error } = await supabase.from('lab_kits').delete().eq('id', k.id).eq('status', 'registered').select('id').then((r) => r, () => ({ data: null, error: { message: 'failed' } }));
    if (error || !data?.length) setKitRemoveFailed(k.id);
    await refresh().catch(() => {});
  };
  const kitCard = (k: LabKit) => (
    <Card key={k.id} style={{ gap: space(1.5) }}>
      <Row wrap style={{ justifyContent: 'space-between' }}>
        <TextCol>
          <H2 style={{ fontSize: 15 }}>{t('kits.kit', { code: k.kitCode })}</H2>
          <Small>
            {member(k.memberId)?.name} · {labs.find((l) => l.id === k.labId)?.name ?? t('by.partnerLab')} · {relTime(k.statusAt)}
          </Small>
        </TextCol>
        <Pill text={t(`kits.status.${k.status}`)} color={k.status === 'rejected' ? colors.coral : colors.bridge} />
      </Row>
      {kitRemovable(k, me.id, state.members, canManageFamily(me, state.members, demo)) ? (
        <ConfirmButton icon="trash-outline" title={t('kits.remove')} message={t('kits.removeConfirm')} confirmTitle={t('kits.remove')} onConfirm={() => removeKit(k)} />
      ) : null}
      {kitRemoveFailed === k.id ? <Small style={{ color: colors.coralDeep }}>{t('kits.removeFailed')}</Small> : null}
    </Card>
  );

  return (
    <Screen>
      <Stack.Screen options={{ title: t('title') }} />
      <Intro icon="flask" color={colors.plum}>
        {t('intro')}
      </Intro>
      <Row style={{ flexWrap: 'wrap' }}>
        <Stat label={t('stats.streak')} value={`${streak}`} sub={t('stats.streakSub')} color={colors.sage} icon="checkmark-done" />
        <Stat label={t('stats.last')} value={last ? fmtDay(last.day) : '—'} sub={last ? t(`results.${last.result}`) : t('stats.none')} color={last ? RESULT_COLOR[last.result] : colors.muted} icon="time" />
        <Stat label={t('stats.month')} value={`${count30}`} sub={t('stats.monthSub')} color={colors.bridge} icon="calendar" />
      </Row>
      <Row style={{ flexWrap: 'wrap', gap: 8 }}>
        <Button title={t('add')} icon="add" onPress={() => { reset(); setScanStep(false); setOpen(true); }} style={{ flexGrow: 1 }} />
        <Button kind="secondary" title={t('scan.button')} icon="scan" onPress={startScan} style={{ flexGrow: 1 }} />
      </Row>

      {labs.length ? (
        <Section title={t('kits.title')} action={<Button small kind="ghost" icon="add" title={t('kits.register')} onPress={() => { setKitErr(''); setKitOpen(true); }} />}>
          {kits.length ? kits.map(kitCard) : <Small>{t('kits.empty', { lab: labs[0].name })}</Small>}
        </Section>
      ) : null}

      <Section title={t('history')}>{tests.length ? tests.map(card) : <Empty icon="flask-outline" title={t('empty.title')} body={t('empty.body')} />}</Section>
      <Small>{t('privacy')}</Small>

      {/* Stays open while a report is being read, so the result has a sheet to show in. */}
      <Sheet visible={open} onClose={() => { if (!busy && !saving) { setOpen(false); setFailed(null); } }} title={scanStep ? t('scan.title') : t('add')}>
        {scanStep ? (
          <>
            <Body>{t('scan.body')}</Body>
            <DocSource busy={busy} pastePlaceholder={t('scan.pastePlaceholder')} onFiles={(files) => scan({ files })} onText={(text) => scan({ text })} />
            {err ? <Small style={{ color: colors.coralDeep }}>{err}</Small> : null}
            {!live ? <Small>{t('scan.demo')}</Small> : null}
          </>
        ) : (
          <>
            {reading ? (
              <Card tint={colors.bridgeSoft} style={{ gap: space(1.5) }}>
                <Label>{t('scan.readingTitle')}</Label>
                <Body>{reading.summary}</Body>
                {reading.prescribedNote ? <Small style={{ color: colors.ink }}>{reading.prescribedNote}</Small> : null}
                <Small>{t('scan.check')}</Small>
              </Card>
            ) : null}
            <Label>{t('sheet.who')}</Label>
            <MemberPicker value={who} onChange={setWho} />
            <Label>{t('sheet.day')}</Label>
            <Chips options={dayOptions} value={day} onChange={setDay} labels={dayLabels} />
            <Label>{t('sheet.kind')}</Label>
            <Chips options={KINDS} value={kind} onChange={setKind} labels={Object.fromEntries(KINDS.map((k) => [k, t(`kinds.${k}`)]))} />
            <Label>{t('sheet.source')}</Label>
            <Chips options={SOURCES} value={source} onChange={setSource} labels={Object.fromEntries(SOURCES.map((k) => [k, t(`sources.${k}`)]))} />
            <Label>{t('sheet.result')}</Label>
            <Chips options={RESULTS} value={result} onChange={setResult} labels={Object.fromEntries(RESULTS.map((k) => [k, t(`results.${k}`)]))} />
            {result === 'positive' ? (
              <>
                <Label>{t('sheet.substances')}</Label>
                <MultiChips options={SUBSTANCES} values={subs} onToggle={(v) => setSubs((xs) => (xs.includes(v) ? xs.filter((x) => x !== v) : [...xs, v]))} labels={Object.fromEntries(SUBSTANCES.map((k) => [k, t(`substances.${k}`)]))} />
              </>
            ) : null}
            {result === 'missed' || result === 'refused' ? <Small>{t('sheet.missedHint')}</Small> : null}
            <Row style={{ justifyContent: 'space-between' }}>
              <View style={{ flex: 1 }}>
                <Body>{t('sheet.observed')}</Body>
                <Small>{t('sheet.observedHint')}</Small>
              </View>
              <Switch value={observed} onValueChange={setObserved} accessibilityLabel={t('sheet.observed')} />
            </Row>
            <Field label={t('sheet.note')} value={note} onChangeText={(v) => setNote(limitTyped(note, v, LIMITS.testNote))} placeholder={t('sheet.notePlaceholder')} />
            {failed ? <Small style={{ color: colors.coralDeep }}>{failed}</Small> : null}
            <Button title={saving ? t('common:actions.oneMoment') : t('common:actions.save')} disabled={saving} onPress={save} />
          </>
        )}
      </Sheet>

      {/* Stays open while a registration is on its way, so a failure is shown where it can be read. */}
      <Sheet visible={kitOpen} onClose={() => { if (!kitSaving.current) setKitOpen(false); }} title={t('kits.register')}>
        <Body>{t('kits.body')}</Body>
        {labs.length > 1 ? <Chips options={labs.map((l) => l.id)} value={kitLab} onChange={setKitLab} labels={Object.fromEntries(labs.map((l) => [l.id, l.name]))} /> : null}
        <Label>{t('sheet.who')}</Label>
        <MemberPicker value={who} onChange={setWho} />
        <Field label={t('kits.code')} value={kitCode} onChangeText={setKitCode} editable={!kitBusy} autoCapitalize="characters" autoCorrect={false} placeholder="SK-000000" maxLength={LIMITS.kitCode} />
        {kitErr ? <Small style={{ color: colors.coralDeep }}>{kitErr}</Small> : null}
        <Button title={kitBusy ? t('common:actions.oneMoment') : t('kits.save')} icon="checkmark" disabled={kitBusy} onPress={registerKit} />
      </Sheet>
    </Screen>
  );
}
