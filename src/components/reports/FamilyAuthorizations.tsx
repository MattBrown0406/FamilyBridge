import { router, useFocusEffect } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { ConfirmButton } from '@/components/ConfirmButton';
import { Body, Button, Card, Field, H2, Row, Small } from '@/components/ui';
import { useBusy } from '@/components/useBusy';
import { dayKey, fmtDayYear } from '@/lib/dates';
import { orgName } from '@/lib/orgName';
import { authorizationState } from '@/lib/reportHtml';
import { answerAuthorization, familyAuthorizations, familyReports, revokeAuthorization, type ReportAuthorization, type ReportLogEntry, type ReportSection } from '@/lib/reports';
import { useFamily } from '@/store/FamilyStore';
import { colors, space } from '@/theme';
import type { FamilyState, Member } from '@/types';

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));

/** Only the person in recovery, in a synced family, answers report authorizations (they're theirs). */
const isMine = (me: Member | undefined, mode: string, familyId?: string) => !!me && me.role === 'recovery' && !me.left && mode === 'synced' && !!familyId;
const linkedNow = (state: FamilyState, orgId: string) =>
  (state.care?.links ?? []).some((l) => l.orgId === orgId && l.status === 'active' && (!l.expiresAt || Date.parse(l.expiresAt) > Date.now()));

/** This person's authorizations (the database sends only their own) and, when asked, the reports made under them. */
function useMyAuthorizations(familyId: string | null, withReports: boolean) {
  const [auths, setAuths] = useState<ReportAuthorization[] | null>(null);
  const [reports, setReports] = useState<ReportLogEntry[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const seq = useRef(0);
  const reload = useCallback(async () => {
    if (!familyId) return;
    const n = ++seq.current;
    try {
      const [a, r] = await Promise.all([familyAuthorizations(familyId), withReports ? familyReports(familyId) : Promise.resolve(null)]);
      if (n !== seq.current) return;
      setAuths(a);
      setReports(r);
      setError(null);
    } catch (e) {
      if (n === seq.current) setError(message(e));
    }
  }, [familyId, withReports]);
  // Read each time the screen comes back (an answer given on another phone, a new request).
  useFocusEffect(
    useCallback(() => {
      void reload();
    }, [reload]),
  );
  return { auths, reports, error, reload };
}

/**
 * Person in recovery, on a practice's page: its requests waiting for an answer, signed ones, and reports made.
 * `ended`: the page of a practice the family is no longer connected to. An authorization ends with the connection (the
 * database takes it back then), but one still standing from before that rule can be taken back here, and the reports
 * made under it stay listed; nothing new is signed for a practice that isn't connected.
 */
export function AuthorizationCards({ orgId, ended = false }: { orgId: string; ended?: boolean }) {
  const { t } = useTranslation('reports');
  const { state, me, mode } = useFamily();
  const mine = isMine(me, mode, state.familyId);
  const { auths, reports, error, reload } = useMyAuthorizations(mine ? state.familyId ?? null : null, true);
  if (!mine || !auths) return error && mine ? <Small style={{ color: colors.coralDeep }}>{error}</Small> : null;
  const today = dayKey();
  const practice = orgName(state.care?.orgs.find((o) => o.id === orgId)) || t('family.thePractice');
  const asker = (a: ReportAuthorization) => state.care?.staff.find((s) => s.id === a.requestedBy)?.name || practice;
  const list = auths.filter((a) => a.orgId === orgId && a.memberId === me.id);
  const waiting = ended ? [] : list.filter((a) => a.status === 'requested');
  const signed = list.filter((a) => authorizationState(a, today) === 'signed');
  const ids = new Set(list.map((a) => a.id));
  const made = (reports ?? []).filter((r) => r.orgId === orgId && ids.has(r.authorizationId));
  if (!waiting.length && !signed.length && !made.length) return null;
  return (
    <View style={{ gap: space(3) }}>
      {error ? <Small style={{ color: colors.coralDeep }}>{error}</Small> : null}
      {waiting.map((a) => (
        <RequestCard key={a.id} a={a} practice={practice} asker={asker(a)} onAnswered={reload} />
      ))}
      {signed.map((a) => (
        <SignedCard key={a.id} a={a} practice={practice} onRevoked={reload} />
      ))}
      {made.length ? (
        <Card style={{ gap: space(1.5) }}>
          <Body style={{ fontWeight: '700' }}>{t('family.reportsTitle')}</Body>
          {made.map((r) => (
            <Small key={r.id} style={{ color: colors.ink }}>
              {t('family.reportLine', { date: fmtDayYear(dayKey(new Date(r.createdAt))), recipient: r.recipient, from: fmtDayYear(r.fromDay), to: fmtDayYear(r.toDay) })}
            </Small>
          ))}
        </Card>
      ) : null}
    </View>
  );
}

function Details({ a }: { a: ReportAuthorization }) {
  const { t } = useTranslation('reports');
  return (
    <View style={{ gap: 4 }}>
      <Small style={{ color: colors.ink }}>{t('family.recipient', { recipient: a.recipient })}</Small>
      {a.purpose ? <Small style={{ color: colors.ink }}>{t('family.purpose', { purpose: a.purpose })}</Small> : null}
      <Small style={{ color: colors.ink }}>{t('family.whatParts')}</Small>
      {a.sections.map((s: ReportSection) => (
        <Small key={s} style={{ color: colors.ink }}>
          {t('family.bullet', { text: t(`plain.${s}`) })}
        </Small>
      ))}
      <Small>{t('family.until', { date: fmtDayYear(a.expiresOn) })}</Small>
    </View>
  );
}

function RequestCard({ a, practice, asker, onAnswered }: { a: ReportAuthorization; practice: string; asker: string; onAnswered: () => Promise<void> }) {
  const { t } = useTranslation('reports');
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const { busy, guard } = useBusy();
  const answer = (sign: boolean) =>
    guard(async () => {
      setError(null);
      if (sign && name.trim().length < 2) return setError(t('family.nameNeeded'));
      try {
        await answerAuthorization(a.id, sign, sign ? name.trim() : '');
      } catch (e) {
        // Refused: the typed name stays, with why.
        return setError(message(e));
      }
      setName('');
      await onAnswered();
    });
  return (
    <Card style={{ gap: space(2), borderColor: colors.bridge, borderWidth: 1 }}>
      <H2 style={{ fontSize: 16 }}>{t('family.askTitle', { name: asker, practice })}</H2>
      <Details a={a} />
      <Body>{t('family.statement', { practice, recipient: a.recipient, date: fmtDayYear(a.expiresOn) })}</Body>
      <Field label={t('family.nameLabel')} value={name} onChangeText={setName} autoCapitalize="words" autoComplete="name" maxLength={120} />
      {error ? <Small style={{ color: colors.coralDeep }}>{error}</Small> : null}
      <Button icon="create-outline" title={busy ? t('common:actions.oneMoment') : t('family.sign')} disabled={busy || name.trim().length < 2} onPress={() => answer(true)} />
      <ConfirmButton kind="secondary" title={t('family.decline')} message={t('family.declineConfirm', { practice })} disabled={busy} onConfirm={() => answer(false)} />
    </Card>
  );
}

function SignedCard({ a, practice, onRevoked }: { a: ReportAuthorization; practice: string; onRevoked: () => Promise<void> }) {
  const { t } = useTranslation('reports');
  const [error, setError] = useState<string | null>(null);
  return (
    <Card style={{ gap: space(2) }}>
      <Body style={{ fontWeight: '700' }}>{t('family.signedTitle', { recipient: a.recipient })}</Body>
      {a.signedName && a.signedAt ? <Small>{t('family.signedOn', { name: a.signedName, date: fmtDayYear(dayKey(new Date(a.signedAt))) })}</Small> : null}
      <Details a={a} />
      <Row style={{ flexWrap: 'wrap', gap: 8 }}>
        <ConfirmButton
          title={t('family.revoke')}
          message={t('family.revokeConfirm', { practice, recipient: a.recipient })}
          onConfirm={async () => {
            setError(null);
            try {
              await revokeAuthorization(a.id);
            } catch (e) {
              return setError(message(e));
            }
            await onRevoked();
          }}
        />
      </Row>
      {error ? <Small style={{ color: colors.coralDeep }}>{error}</Small> : null}
    </Card>
  );
}

/** Person in recovery, on Today: an authorization a connected practice is waiting on. */
export function AuthorizationPrompt() {
  const { t } = useTranslation('reports');
  const { state, me, mode } = useFamily();
  const mine = isMine(me, mode, state.familyId);
  const { auths } = useMyAuthorizations(mine ? state.familyId ?? null : null, false);
  if (!mine) return null;
  const waiting = (auths ?? []).find((a) => a.status === 'requested' && a.memberId === me.id && linkedNow(state, a.orgId));
  if (!waiting) return null;
  const practice = orgName(state.care?.orgs.find((o) => o.id === waiting.orgId)) || t('family.thePractice');
  return (
    <Card style={{ gap: space(2), borderColor: colors.bridge, borderWidth: 1 }}>
      <Body style={{ fontWeight: '700' }}>{t('prompt.title', { practice })}</Body>
      <Small>{t('prompt.body', { practice, recipient: waiting.recipient })}</Small>
      <Button small icon="document-text-outline" title={t('prompt.open')} onPress={() => router.push(`/tools/professional/${waiting.orgId}`)} />
    </Card>
  );
}
