// The intake package's parts: the practice's setup line and family-file tab, and the family helper's card and prompt.
import { Ionicons } from '@expo/vector-icons';
import { router, useFocusEffect } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { Body, Button, Card, Empty, Field, H2, Pill, Row, Section, Small } from '@/components/ui';
import { useBusy } from '@/components/useBusy';
import { dayKey, fmtDayYear, fmtTime } from '@/lib/dates';
import { INTAKE_MAX, familyIntakes, intakeTemplate, myIntake, submitIntake, type IntakeResponse, type IntakeTemplate } from '@/lib/intake';
import { limitTyped } from '@/lib/limits';
import { orgName } from '@/lib/orgName';
import { useFamily } from '@/store/FamilyStore';
import { usePro } from '@/store/ProStore';
import type { CaseRow } from '@/store/useCaseload';
import { colors, space } from '@/theme';
import { answersFor, hasIntake, intakeHtml, isIntakeHelper, isIntakeOwner, nameOk, ongoingOrgIds, pendingOrgs, questionLabel } from './intakeRules';
import { printHtml } from './printHtml';

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));
const when = (iso: string) => `${fmtDayYear(dayKey(new Date(iso)))} ${fmtTime(iso)}`;
const day = (iso: string) => fmtDayYear(dayKey(new Date(iso)));

/** The questions as asked and what was answered (the practice's view, and the helper's own). */
function Answers({ r }: { r: IntakeResponse }) {
  const { t } = useTranslation('intake');
  return (
    <View style={{ gap: space(2) }}>
      {r.questions.map((q) => (
        <View key={q.id} style={{ gap: 2 }}>
          <Body style={{ fontWeight: '700' }}>{questionLabel(q, t)}</Body>
          {r.answers[q.id] ? <Body>{r.answers[q.id]}</Body> : <Small>{t('pro.noAnswer')}</Small>}
        </View>
      ))}
      {!r.questions.length ? <Small>{t('pro.noQuestions')}</Small> : null}
    </View>
  );
}

/** The agreement and policy, in full. */
function Terms({ agreement, policy }: { agreement: string; policy: string }) {
  const { t } = useTranslation('intake');
  return (
    <View style={{ gap: space(2) }}>
      {agreement.trim() ? (
        <View style={{ gap: space(1) }}>
          <H2 style={{ fontSize: 16 }}>{t('terms.agreement')}</H2>
          <Body>{agreement}</Body>
        </View>
      ) : null}
      {policy.trim() ? (
        <View style={{ gap: space(1) }}>
          <H2 style={{ fontSize: 16 }}>{t('terms.policy')}</H2>
          <Body>{policy}</Body>
        </View>
      ) : null}
    </View>
  );
}

/* ---------- Practice ---------- */

/** Practice: the family file's Intake tab. */
export function ProIntake({ row }: { row: CaseRow }) {
  const { t } = useTranslation('intake');
  const { pro } = usePro();
  const { mode } = useFamily();
  const live = mode === 'pro';
  const familyId = row.c.link.familyId;
  const orgId = row.c.link.orgId;
  const [read, setRead] = useState<{ familyId: string; list: IntakeResponse[] } | null>(null);
  const [readErr, setReadErr] = useState<string | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  const [printErr, setPrintErr] = useState<{ id: string; text: string } | null>(null);
  const { busy, guard } = useBusy();
  const seq = useRef(0);

  const load = useCallback(async () => {
    if (!live) return;
    const mine = ++seq.current;
    setReadErr(null);
    try {
      const list = await familyIntakes(familyId, orgId);
      if (mine === seq.current) setRead({ familyId, list });
    } catch (e) {
      if (mine === seq.current) setReadErr(errText(e));
    }
  }, [live, familyId, orgId]);
  useEffect(() => {
    void load();
    return () => {
      seq.current++;
    };
  }, [load]);

  if (!live) {
    return (
      <Section title={t('pro.title')}>
        <Card tint={colors.sunriseSoft}>
          <Small style={{ color: colors.ink }}>{t('pro.demo')}</Small>
        </Card>
      </Section>
    );
  }
  const list = read && read.familyId === familyId ? read.list : null;
  const memberName = (id: string) => row.c.family.members.find((m) => m.id === id)?.name ?? t('pro.someone');
  const practice = orgName(pro?.org);

  const print = (r: IntakeResponse) =>
    guard(async () => {
      setPrintErr(null);
      const html = intakeHtml({ practice, family: row.c.family.familyName, member: memberName(r.memberId), response: r, signedAt: when(r.signedAt), t });
      if (!(await printHtml(html))) setPrintErr({ id: r.id, text: t('pro.printBlocked') });
    });

  return (
    <Section title={t('pro.title')}>
      {readErr ? (
        <Card tint={colors.coralSoft} style={{ gap: space(2) }}>
          <Small style={{ color: colors.ink }}>{readErr}</Small>
          <Button small kind="secondary" title={t('common:actions.tryAgain')} onPress={() => void load()} />
        </Card>
      ) : null}
      {!list && !readErr ? <Small>{t('loading')}</Small> : null}
      {list && !list.length ? <Empty icon="clipboard-outline" title={t('pro.none')} body={t('pro.noneBody')} /> : null}
      {(list ?? []).map((r) => (
        <Card key={r.id} style={{ gap: space(2) }}>
          <Row style={{ justifyContent: 'space-between', alignItems: 'flex-start' }}>
            <View style={{ flex: 1, gap: 2 }}>
              <H2 style={{ fontSize: 16 }}>{memberName(r.memberId)}</H2>
              <Small>{t('pro.signed', { name: r.signedName, date: when(r.signedAt) })}</Small>
            </View>
            <Pill text={t('pro.version', { version: r.version })} color={colors.bridge} />
          </Row>
          <Answers r={r} />
          <Button
            small
            kind="ghost"
            icon={open === r.id ? 'chevron-up' : 'document-text-outline'}
            title={open === r.id ? t('pro.hideSigned') : t('pro.showSigned')}
            onPress={() => setOpen(open === r.id ? null : r.id)}
          />
          {open === r.id ? <Terms agreement={r.agreement} policy={r.policy} /> : null}
          <Button small kind="secondary" icon="print-outline" title={t('pro.print')} disabled={busy} onPress={() => print(r)} />
          {printErr?.id === r.id ? <Small style={{ color: colors.coralDeep }}>{printErr.text}</Small> : null}
        </Card>
      ))}
    </Section>
  );
}

/** Practice tab: set up the practice's intake (owner). */
export function IntakeSetupSection() {
  const { t } = useTranslation('intake');
  const { pro } = usePro();
  const { mode } = useFamily();
  const live = mode === 'pro';
  const orgId = pro?.org.id;
  const owner = isIntakeOwner(pro);
  const [read, setRead] = useState<{ orgId: string; template: IntakeTemplate | null } | null>(null);
  const [readErr, setReadErr] = useState<string | null>(null);
  const seq = useRef(0);

  const load = useCallback(async () => {
    if (!live || !orgId) return;
    const mine = ++seq.current;
    setReadErr(null);
    try {
      const template = await intakeTemplate(orgId);
      if (mine === seq.current) setRead({ orgId, template });
    } catch (e) {
      if (mine === seq.current) setReadErr(errText(e));
    }
  }, [live, orgId]);
  // Read again on coming back from the editor.
  useFocusEffect(
    useCallback(() => {
      void load();
      return () => {
        seq.current++;
      };
    }, [load]),
  );

  if (!pro) return null;
  if (!live) {
    return (
      <Section title={t('setup.title')}>
        <Card tint={colors.sunriseSoft} style={{ gap: space(2) }}>
          <Small style={{ color: colors.ink }}>{t('setup.demo')}</Small>
        </Card>
      </Section>
    );
  }
  const template = read && read.orgId === orgId ? read.template : undefined;
  const set = hasIntake(template);
  return (
    <Section title={t('setup.title')}>
      <Card style={{ gap: space(2) }}>
        <Row>
          <Ionicons name="clipboard-outline" size={18} color={colors.bridge} />
          <Body style={{ flex: 1, fontWeight: '700' }}>
            {template === undefined ? t('loading') : set ? t('setup.isSet', { version: template.version }) : t('setup.notSet')}
          </Body>
        </Row>
        <Small>{owner ? t('setup.ownerBody') : t('setup.staffBody')}</Small>
        {readErr ? <Small style={{ color: colors.coralDeep }}>{readErr}</Small> : null}
        {owner ? (
          <Button small icon={set ? 'create-outline' : 'add'} title={set ? t('setup.edit') : t('setup.start')} onPress={() => router.push('/pro/intake')} />
        ) : null}
      </Card>
    </Section>
  );
}

/* ---------- Family ---------- */

/** Family: on a practice's page, this helper's intake for it. */
export function IntakeCard({ orgId }: { orgId: string }) {
  const { t } = useTranslation('intake');
  const { state, me, mode } = useFamily();
  const familyId = state.familyId;
  const eligible = isIntakeHelper(me, mode) && !!familyId && ongoingOrgIds(state.care).includes(orgId);
  const meId = me?.id;
  const [read, setRead] = useState<{ key: string; template: IntakeTemplate | null; mine: IntakeResponse | null } | null>(null);
  const [readErr, setReadErr] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [showMine, setShowMine] = useState(false);
  const [answers, setAnswers] = useState<Record<string, string>>({});
  const [name, setName] = useState('');
  const [err, setErr] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  const { busy, guard } = useBusy();
  const seq = useRef(0);
  const key = `${familyId}|${orgId}|${meId}`;

  const load = useCallback(async () => {
    if (!eligible || !familyId || !meId) return;
    const mine = ++seq.current;
    setReadErr(null);
    try {
      const [template, response] = await Promise.all([intakeTemplate(orgId), myIntake(familyId, orgId, meId)]);
      if (mine === seq.current) setRead({ key, template, mine: response });
    } catch (e) {
      if (mine === seq.current) setReadErr(errText(e));
    }
  }, [eligible, familyId, orgId, meId, key]);
  useEffect(() => {
    void load();
    return () => {
      seq.current++;
    };
  }, [load]);

  if (!eligible) return null;
  const current = read && read.key === key ? read : null;
  if (readErr && !current) {
    return (
      <Card tint={colors.coralSoft} style={{ gap: space(2) }}>
        <Small style={{ color: colors.ink }}>{readErr}</Small>
        <Button small kind="secondary" title={t('common:actions.tryAgain')} onPress={() => void load()} />
      </Card>
    );
  }
  if (!current || !hasIntake(current.template)) return null;
  const template = current.template;
  const mine = current.mine;
  const practice = orgName(state.care?.orgs.find((o) => o.id === orgId)) || t('card.thePractice');
  const filling = !mine || open;

  const start = () => {
    setErr(null);
    setNote(null);
    setAnswers(mine ? { ...mine.answers } : {});
    setName('');
    setOpen(true);
  };
  const send = () =>
    guard(async () => {
      if (!nameOk(name)) return setErr(t('card.nameNeeded'));
      setErr(null);
      try {
        await submitIntake(familyId!, orgId, answersFor(template.questions, answers), name.trim(), template.version);
        setOpen(false);
        setName('');
        setNote(t('card.sent', { practice }));
        await load();
      } catch (e) {
        const m = errText(e);
        setErr(m);
        // The practice changed its intake meanwhile: the new one shows, with what was typed kept, to look over again.
        if (m === t('errors.changed')) await load();
      }
    });

  if (!filling) {
    return (
      <Card style={{ gap: space(2) }}>
        <Row>
          <Ionicons name="checkmark-circle" size={18} color={colors.sage} />
          <Body style={{ flex: 1, fontWeight: '700' }}>{t('card.title', { practice })}</Body>
        </Row>
        <Small>{t('card.signedOn', { date: day(mine.signedAt), name: mine.signedName })}</Small>
        {mine.version < template.version ? <Small style={{ color: colors.ink }}>{t('card.newer', { practice })}</Small> : null}
        {note ? <Small style={{ color: colors.sageDeep }}>{note}</Small> : null}
        <Row style={{ flexWrap: 'wrap', gap: 8 }}>
          <Button small kind="ghost" icon={showMine ? 'chevron-up' : 'eye-outline'} title={showMine ? t('card.hide') : t('card.view')} onPress={() => setShowMine(!showMine)} />
          <Button small kind="secondary" icon="create-outline" title={t('card.update')} onPress={start} />
        </Row>
        {showMine ? (
          <>
            <Answers r={mine} />
            <Terms agreement={mine.agreement} policy={mine.policy} />
          </>
        ) : null}
      </Card>
    );
  }

  if (!open) {
    return (
      <Card style={{ gap: space(2), borderColor: colors.bridge, borderWidth: 1 }}>
        <Row>
          <Ionicons name="clipboard-outline" size={18} color={colors.bridge} />
          <Body style={{ flex: 1, fontWeight: '700' }}>{t('card.title', { practice })}</Body>
        </Row>
        <Small>{t('card.ask', { practice })}</Small>
        <Button small icon="create-outline" title={t('card.start')} onPress={start} />
      </Card>
    );
  }

  return (
    <Card style={{ gap: space(3), borderColor: colors.bridge, borderWidth: 1 }}>
      <H2 style={{ fontSize: 17 }}>{t('card.title', { practice })}</H2>
      <Small>{t('card.formIntro')}</Small>
      {template.questions.map((q) => {
        const label = questionLabel(q, t);
        return (
          <View key={q.id} style={{ gap: space(1) }}>
            <Body style={{ fontWeight: '700' }}>{label}</Body>
            <Field
              accessibilityLabel={label}
              value={answers[q.id] ?? ''}
              onChangeText={(v) => setAnswers((a) => ({ ...a, [q.id]: limitTyped(a[q.id] ?? '', v, INTAKE_MAX.answer) }))}
              placeholder={t('card.answerPlaceholder')}
              multiline
            />
          </View>
        );
      })}
      <Terms agreement={template.agreement} policy={template.policy} />
      <Card tint={colors.plumSoft} style={{ flexDirection: 'row', gap: space(2), alignItems: 'flex-start' }}>
        <Ionicons name="shield-checkmark" size={16} color={colors.plum} style={{ marginTop: 2 }} />
        <Small style={{ flex: 1, color: colors.ink }}>{t('card.consent', { practice })}</Small>
      </Card>
      <Field label={t('card.nameLabel')} value={name} onChangeText={setName} autoCapitalize="words" autoComplete="name" maxLength={120} />
      <Small>{t('card.signNote')}</Small>
      {err ? <Small style={{ color: colors.coralDeep }}>{err}</Small> : null}
      <Row style={{ flexWrap: 'wrap', gap: 8 }}>
        <Button icon="create-outline" title={busy ? t('common:actions.oneMoment') : t('card.sign')} disabled={busy || !nameOk(name)} onPress={send} />
        <Button kind="ghost" title={t('common:actions.cancel')} disabled={busy} onPress={() => (setOpen(false), setErr(null))} />
      </Row>
    </Card>
  );
}

/** Family: on Today, an intake waiting to be filled in. */
export function IntakePrompt() {
  const { t } = useTranslation('intake');
  const { state, me, mode } = useFamily();
  const familyId = state.familyId;
  const helper = isIntakeHelper(me, mode) && !!familyId;
  const orgIds = helper ? ongoingOrgIds(state.care) : [];
  const meId = me?.id;
  const key = `${familyId}|${meId}|${orgIds.join(',')}`;
  const [read, setRead] = useState<{ key: string; pending: string[] } | null>(null);
  const seq = useRef(0);

  const load = useCallback(async () => {
    // Only with a live ongoing connection: most families have none, and read nothing.
    if (!helper || !familyId || !meId || !orgIds.length) return;
    const mine = ++seq.current;
    try {
      const reads = await Promise.all(
        orgIds.map(async (orgId) => {
          const template = await intakeTemplate(orgId);
          return { orgId, template, mine: hasIntake(template) ? await myIntake(familyId, orgId, meId) : null };
        }),
      );
      if (mine === seq.current) setRead({ key, pending: pendingOrgs(reads) });
    } catch {
      // Today stays quiet: the practice's page shows the intake and any trouble reading it.
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [key, helper]);
  useFocusEffect(
    useCallback(() => {
      void load();
      return () => {
        seq.current++;
      };
    }, [load]),
  );

  if (!helper || !orgIds.length) return null;
  const orgId = read && read.key === key ? read.pending.find((id) => orgIds.includes(id)) : undefined;
  if (!orgId) return null;
  const practice = orgName(state.care?.orgs.find((o) => o.id === orgId)) || t('card.thePractice');
  return (
    <Card style={{ gap: space(2), borderColor: colors.bridge, borderWidth: 1 }}>
      <Row>
        <Ionicons name="clipboard-outline" size={18} color={colors.bridge} />
        <Body style={{ flex: 1, fontWeight: '700' }}>{t('prompt.title', { practice })}</Body>
      </Row>
      <Small>{t('prompt.body', { practice })}</Small>
      <Button small icon="create-outline" title={t('prompt.open')} onPress={() => router.push(`/tools/professional/${orgId}`)} />
    </Card>
  );
}
