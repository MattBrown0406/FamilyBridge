import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { DateTimeField } from '@/components/DateTimeField';
import { Body, Button, Card, Chips, Field, H2, Intro, MultiChips, Pill, Row, Section, Sheet, Small } from '@/components/ui';
import { useBusy } from '@/components/useBusy';
import { addDays, dayKey, fmtDayYear } from '@/lib/dates';
import { orgName } from '@/lib/orgName';
import { END_CHOICES, RANGE_PRESETS, authorizationState, endDayIn, endDayOk, reportHtml, reportModel, reportRange, sectionsOffered, type AuthorizationState, type RangePreset, type Translate } from '@/lib/reportHtml';
import { REPORT_SECTIONS, authorizationLive, familyAuthorizations, familyReports, logReport, requestAuthorization, type ReportAuthorization, type ReportLogEntry, type ReportSection } from '@/lib/reports';
import { printReport } from '@/components/reports/printReport';
import { useFamily } from '@/store/FamilyStore';
import { usePro } from '@/store/ProStore';
import type { CaseRow } from '@/store/useCaseload';
import { colors, space } from '@/theme';
import type { Member } from '@/types';

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
const STATE_COLOR: Record<AuthorizationState, string> = { requested: colors.sunrise, signed: colors.sage, declined: colors.coral, revoked: colors.coral, ended: colors.muted };
type EndChoice = (typeof END_CHOICES)[number] | 'custom';
const END_OPTIONS = [...END_CHOICES.map((n) => String(n)), 'custom'] as const;

/** People in recovery a practice can ask: with their own account, still in the family. */
export const askable = (members: Member[]) => members.filter((m) => m.role === 'recovery' && !!m.userId && !m.left && m.status !== 'pending');

/**
 * Practice, the family file's Reports tab: the authorizations it asked the person in recovery for, asking for one,
 * making a report under a live one (logged on the server first, then printed or saved as a PDF), and the reports made.
 */
export function ProReports({ row }: { row: CaseRow }) {
  const { t } = useTranslation('reports');
  const { mode } = useFamily();
  const { staffName } = usePro();
  const live = mode === 'pro';
  const familyId = row.c.link.familyId;
  const orgId = row.c.link.orgId;
  const [auths, setAuths] = useState<ReportAuthorization[] | null>(null);
  const [reports, setReports] = useState<ReportLogEntry[] | null>(null);
  const [readError, setReadError] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const [making, setMaking] = useState<string | null>(null);
  // Only the latest read lands (a reload after an action can overtake the first one).
  const seq = useRef(0);
  const load = useCallback(async () => {
    if (!live) return;
    const n = ++seq.current;
    try {
      const [a, r] = await Promise.all([familyAuthorizations(familyId), familyReports(familyId)]);
      if (n !== seq.current) return;
      setAuths(a.filter((x) => x.orgId === orgId));
      setReports(r.filter((x) => x.orgId === orgId));
      setReadError(null);
    } catch (e) {
      if (n === seq.current) setReadError(message(e));
    }
  }, [live, familyId, orgId]);
  useEffect(() => {
    void load();
  }, [load]);

  if (!live) {
    return (
      <Section title={t('pro.title')}>
        <Intro icon="document-text-outline">{t('pro.intro')}</Intro>
        <Small>{t('pro.demo')}</Small>
      </Section>
    );
  }

  const today = dayKey();
  const members = row.c.family.members;
  const nameOf = (id: string) => members.find((m) => m.id === id)?.name ?? t('pro.personGone');
  const sectionList = (ss: ReportSection[]) => ss.map((s) => t(`sections.${s}`)).join(', ');
  const makingAuth = auths?.find((a) => a.id === making && authorizationLive(a, today));

  return (
    <Section title={t('pro.title')}>
      <Intro icon="document-text-outline">{t('pro.intro')}</Intro>
      {readError ? (
        <Card tint={colors.coralSoft} style={{ gap: space(2) }}>
          <Body>{readError}</Body>
          <Button small kind="secondary" icon="refresh" title={t('common:actions.tryAgain')} onPress={() => void load()} />
        </Card>
      ) : null}
      <Button icon="create-outline" title={t('ask.open')} onPress={() => setAsking(true)} />

      <H2 style={{ fontSize: 16, marginTop: space(2) }}>{t('pro.authorizations')}</H2>
      {auths === null && !readError ? <Small>{t('pro.loading')}</Small> : null}
      {auths && !auths.length ? <Small>{t('pro.noAuthorizations')}</Small> : null}
      {(auths ?? []).map((a) => {
        const st = authorizationState(a, today);
        return (
          <Card key={a.id} style={{ gap: space(1.5) }}>
            <Row style={{ justifyContent: 'space-between', alignItems: 'flex-start' }}>
              <View style={{ flex: 1, gap: 2 }}>
                <Body style={{ fontWeight: '700' }}>{a.recipient}</Body>
                {a.purpose ? <Small>{a.purpose}</Small> : null}
              </View>
              <Pill text={t(`status.${st}`)} color={STATE_COLOR[st]} />
            </Row>
            <Small style={{ color: colors.ink }}>{t('pro.person', { name: nameOf(a.memberId) })}</Small>
            <Small style={{ color: colors.ink }}>{t('pro.sections', { list: sectionList(a.sections) })}</Small>
            <Small>{t(st === 'ended' ? 'pro.endedOn' : 'pro.endsOn', { date: fmtDayYear(a.expiresOn) })}</Small>
            {a.signedName && a.signedAt ? <Small>{t('pro.signedBy', { name: a.signedName, date: fmtDayYear(dayKey(new Date(a.signedAt))) })}</Small> : null}
            {(st === 'declined' || st === 'revoked') && a.answeredAt ? <Small>{t(`pro.${st}On`, { date: fmtDayYear(dayKey(new Date(a.answeredAt))) })}</Small> : null}
            <Small>{t('pro.askedBy', { name: staffName(a.requestedBy ?? undefined) || t('common:formerStaff'), date: fmtDayYear(dayKey(new Date(a.createdAt))) })}</Small>
            {authorizationLive(a, today) ? <Button small icon="print-outline" title={t('make.open')} onPress={() => setMaking(a.id)} /> : null}
          </Card>
        );
      })}

      <H2 style={{ fontSize: 16, marginTop: space(2) }}>{t('pro.past')}</H2>
      {reports && !reports.length ? <Small>{t('pro.noReports')}</Small> : null}
      {(reports ?? []).map((r) => (
        <Card key={r.id} style={{ gap: 2 }}>
          <Body style={{ fontWeight: '700' }}>{r.recipient}</Body>
          <Small style={{ color: colors.ink }}>{t('pro.madeLine', { date: fmtDayYear(dayKey(new Date(r.createdAt))), name: staffName(r.staffId ?? undefined) || t('common:formerStaff') })}</Small>
          <Small>{t('pro.rangeLine', { from: fmtDayYear(r.fromDay), to: fmtDayYear(r.toDay) })}</Small>
          <Small>{t('pro.sections', { list: sectionList(r.sections) })}</Small>
        </Card>
      ))}
      <Small>{t('pro.note')}</Small>

      <AskSheet row={row} visible={asking} onClose={() => setAsking(false)} onDone={load} />
      {makingAuth ? <MakeSheet key={makingAuth.id} row={row} auth={makingAuth} onClose={() => setMaking(null)} onMade={load} /> : null}
    </Section>
  );
}

/** Ask the person in recovery for an authorization: who receives the report, why, what's in it and until when. */
function AskSheet({ row, visible, onClose, onDone }: { row: CaseRow; visible: boolean; onClose: () => void; onDone: () => Promise<void> }) {
  const { t } = useTranslation('reports');
  const people = askable(row.c.family.members);
  const [picked, setPicked] = useState<string>(people[0]?.id ?? '');
  const [recipient, setRecipient] = useState('');
  const [purpose, setPurpose] = useState('');
  const [sections, setSections] = useState<ReportSection[]>(() => sectionsOffered(REPORT_SECTIONS, row.c.link));
  const [end, setEnd] = useState<EndChoice>(90);
  const [customEnd, setCustomEnd] = useState<Date>(() => addDays(new Date(), 30));
  const [error, setError] = useState<string | null>(null);
  const { busy, guard } = useBusy();
  const today = dayKey();
  // A person chosen before the family changed (removed, left) is no longer a choice.
  const memberId = people.some((m) => m.id === picked) ? picked : people[0]?.id ?? '';
  const endDay = end === 'custom' ? dayKey(customEnd) : endDayIn(today, end);
  const toggle = (s: ReportSection) => setSections((xs) => (xs.includes(s) ? xs.filter((x) => x !== s) : [...xs, s]));

  const send = () =>
    guard(async () => {
      setError(null);
      if (!memberId) return setError(t('ask.noPerson'));
      if (recipient.trim().length < 2) return setError(t('ask.recipientNeeded'));
      if (!sections.length) return setError(t('ask.sectionsNeeded'));
      if (!endDayOk(endDay, today)) return setError(t('errors.dates'));
      try {
        await requestAuthorization(row.c.link.familyId, memberId, recipient.trim(), purpose.trim(), REPORT_SECTIONS.filter((s) => sections.includes(s)), endDay);
      } catch (e) {
        // Refused: what was typed stays, with why.
        return setError(message(e));
      }
      setRecipient('');
      setPurpose('');
      onClose();
      await onDone();
    });

  return (
    <Sheet visible={visible} onClose={onClose} title={t('ask.title')}>
      <Small>{t('ask.intro')}</Small>
      {!people.length ? <Small style={{ color: colors.coralDeep }}>{t('ask.noPerson')}</Small> : null}
      {people.length ? (
        <View style={{ gap: space(1.5) }}>
          <Small style={{ fontWeight: '700', color: colors.ink }}>{t('ask.person')}</Small>
          <Chips options={people.map((m) => m.id)} value={memberId || null} onChange={setPicked} labels={Object.fromEntries(people.map((m) => [m.id, m.name]))} />
        </View>
      ) : null}
      <Field label={t('ask.recipient')} placeholder={t('ask.recipientPlaceholder')} value={recipient} onChangeText={setRecipient} maxLength={160} />
      <Field label={t('ask.purpose')} placeholder={t('ask.purposePlaceholder')} value={purpose} onChangeText={setPurpose} maxLength={300} />
      <View style={{ gap: space(1.5) }}>
        <Small style={{ fontWeight: '700', color: colors.ink }}>{t('ask.sections')}</Small>
        <MultiChips options={REPORT_SECTIONS} values={sections} onToggle={toggle} labels={Object.fromEntries(REPORT_SECTIONS.map((s) => [s, t(`sections.${s}`)]))} />
        <Small>{t('ask.sectionsNote')}</Small>
      </View>
      <View style={{ gap: space(1.5) }}>
        <Small style={{ fontWeight: '700', color: colors.ink }}>{t('ask.until')}</Small>
        <Chips
          options={END_OPTIONS}
          value={String(end) as (typeof END_OPTIONS)[number]}
          onChange={(v) => setEnd(v === 'custom' ? 'custom' : (Number(v) as EndChoice))}
          labels={Object.fromEntries(END_OPTIONS.map((o) => [o, o === 'custom' ? t('ask.otherDay') : t('ask.days', { count: Number(o) })]))}
        />
        {end === 'custom' ? <DateTimeField value={customEnd} onChange={setCustomEnd} minimumDate={addDays(new Date(), 1)} label={t('ask.until')} /> : null}
        <Small>{t('ask.endsOn', { date: fmtDayYear(endDay) })}</Small>
      </View>
      {error ? <Small style={{ color: colors.coralDeep }}>{error}</Small> : null}
      <Button icon="paper-plane-outline" title={busy ? t('common:actions.oneMoment') : t('ask.send')} disabled={busy || !people.length} onPress={send} />
    </Sheet>
  );
}

/** Make a report under a live authorization: the days, the sections (allowed and visible), an optional summary. */
function MakeSheet({ row, auth, onClose, onMade }: { row: CaseRow; auth: ReportAuthorization; onClose: () => void; onMade: () => Promise<void> }) {
  const { t } = useTranslation('reports');
  const { pro, staffName, me } = usePro();
  const offered = sectionsOffered(auth.sections, row.c.link);
  const [preset, setPreset] = useState<RangePreset>('d30');
  const [since, setSince] = useState<Date>(() => addDays(new Date(), -30));
  const [chosen, setChosen] = useState<ReportSection[]>(offered);
  const [summary, setSummary] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [note, setNote] = useState<string | null>(null);
  // What was logged last: printing the same report again (a sheet closed, a printer failed) doesn't log it twice.
  const [loggedKey, setLoggedKey] = useState<string | null>(null);
  const { busy, guard } = useBusy();
  const today = dayKey();
  const range = reportRange(preset, today, preset === 'since' ? dayKey(since) : null);
  const toggle = (s: ReportSection) => setChosen((xs) => (xs.includes(s) ? xs.filter((x) => x !== s) : [...xs, s]));
  const tr: Translate = (k, v) => String(t(k, v as never));

  const make = () =>
    guard(async () => {
      setError(null);
      setNote(null);
      if (!range) return setError(t('errors.range'));
      // An empty summary isn't a part of the report (nor of its log).
      const sections = offered.filter((s) => chosen.includes(s) && (s !== 'summary' || !!summary.trim()));
      if (!sections.length) return setError(t('make.sectionsNeeded'));
      const withSummary = sections.includes('summary') && !!summary.trim();
      const key = JSON.stringify([sections, range.from, range.to, withSummary ? summary.trim() : '']);
      // Logged first: the server checks the authorization, the sections and the days, and refuses otherwise.
      if (key !== loggedKey) {
        try {
          await logReport(auth.id, sections, range.from, range.to);
        } catch (e) {
          return setError(message(e));
        }
        setLoggedKey(key);
        void onMade();
      }
      const f = row.c.family;
      const model = reportModel({ family: f, sessions: row.sessions, memberId: auth.memberId, sections, from: range.from, to: range.to, t: tr });
      const html = reportHtml(
        model,
        {
          practice: orgName(pro?.org),
          person: f.members.find((m) => m.id === auth.memberId)?.name ?? t('pro.personGone'),
          familyName: f.familyName,
          from: range.from,
          to: range.to,
          recipient: auth.recipient,
          madeOn: today,
          madeBy: staffName(pro?.meId) || me?.name || '',
          signedName: auth.signedName ?? '',
          signedOn: auth.signedAt ? dayKey(new Date(auth.signedAt)) : today,
          validUntil: auth.expiresOn,
          // The professional's summary only when the person in recovery authorized one.
          summary: withSummary ? summary : '',
        },
        tr,
        fmtDayYear,
      );
      try {
        await printReport(html);
      } catch {
        return setNote(t('make.printFailed'));
      }
      onClose();
    });

  return (
    <Sheet visible onClose={onClose} title={t('make.title', { recipient: auth.recipient })}>
      <Small>{t('make.intro', { recipient: auth.recipient, date: fmtDayYear(auth.expiresOn) })}</Small>
      <View style={{ gap: space(1.5) }}>
        <Small style={{ fontWeight: '700', color: colors.ink }}>{t('make.range')}</Small>
        <Chips options={RANGE_PRESETS} value={preset} onChange={setPreset} labels={Object.fromEntries(RANGE_PRESETS.map((p) => [p, t(`make.presets.${p}`)]))} />
        {preset === 'since' ? <DateTimeField value={since} onChange={setSince} label={t('make.since')} /> : null}
        {range ? <Small>{t('make.rangeLine', { from: fmtDayYear(range.from), to: fmtDayYear(range.to) })}</Small> : <Small style={{ color: colors.coralDeep }}>{t('errors.range')}</Small>}
      </View>
      <View style={{ gap: space(1.5) }}>
        <Small style={{ fontWeight: '700', color: colors.ink }}>{t('make.sections')}</Small>
        {offered.length ? (
          <MultiChips options={offered} values={chosen} onToggle={toggle} labels={Object.fromEntries(offered.map((s) => [s, t(`sections.${s}`)]))} />
        ) : (
          <Small style={{ color: colors.coralDeep }}>{t('make.nothingVisible')}</Small>
        )}
        {offered.length < auth.sections.length ? <Small>{t('make.notShared')}</Small> : null}
      </View>
      {chosen.includes('summary') && offered.includes('summary') ? (
        <Field label={t('make.summary')} placeholder={t('make.summaryPlaceholder')} value={summary} onChangeText={setSummary} multiline maxLength={4000} />
      ) : null}
      <Small>{t('make.logged')}</Small>
      {error ? <Small style={{ color: colors.coralDeep }}>{error}</Small> : null}
      {note ? <Small style={{ color: colors.coralDeep }}>{note}</Small> : null}
      <Button icon="print-outline" title={busy ? t('common:actions.oneMoment') : t('make.make')} disabled={busy || !offered.length || !range} onPress={make} />
    </Sheet>
  );
}
