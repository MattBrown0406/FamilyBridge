import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Switch, View } from 'react-native';
import { Body, Button, Card, Field, H2, Intro, Label, Pill, Row, Section, Sheet, Small } from '@/components/ui';
import { dayKey, fmtDay } from '@/lib/dates';
import { cancelSent, crisisJourneyKey, handoffError, journeyHandoffs, noteOwnInvite, offersReferAndComplete, previewOutcome } from '@/lib/handoffs';
import { uid } from '@/lib/id';
import { cleanCode } from '@/lib/links';
import { isFileShown } from '@/lib/shownFile';
import { LIMITS, limitTyped } from '@/lib/limits';
import { supabase } from '@/lib/supabase';
import { useFamily } from '@/store/FamilyStore';
import { usePro } from '@/store/ProStore';
import type { CaseRow } from '@/store/useCaseload';
import { colors, radius, space } from '@/theme';
import type { CareHandoff, Organization } from '@/types';

/** Demo practices a professional can refer to while exploring offline. */
const DEMO_TARGETS: Record<string, Organization> = {
  PATHWAYS: { id: 'demo-org-pathways', name: 'Pathways Outpatient', kind: 'outpatient' },
  SERENITY: { id: 'demo-org-serenity', name: 'Serenity House Sober Living', kind: 'sober_living' },
};

function Toggle({ title, body, value, onChange }: { title: string; body: string; value: boolean; onChange: (v: boolean) => void }) {
  return (
    <Row style={{ alignItems: 'flex-start' }}>
      <View style={{ flex: 1, gap: 2 }}>
        <Body>{title}</Body>
        <Small>{body}</Small>
      </View>
      <Switch value={value} onValueChange={onChange} accessibilityLabel={title} />
    </Row>
  );
}

/** Where the family came from, what earlier practices did, and handing them on (or completing care). */
export function ProJourney({ row }: { row: CaseRow }) {
  const { t } = useTranslation('pro');
  const { t: tc } = useTranslation('careTeam');
  const { mode } = useFamily();
  const { pro, update, refresh } = usePro();
  const live = mode === 'pro';
  const fid = row.c.link.familyId;
  const [referOpen, setReferOpen] = useState(false);
  const [doneOpen, setDoneOpen] = useState(false);
  const [code, setCode] = useState('');
  // The practice a lookup found, with the code it was found by: Send hands off to that code, never the field's.
  const [target, setTarget] = useState<{ org: Organization; code: string } | null>(null);
  const [looking, setLooking] = useState(false);
  const [note, setNote] = useState('');
  const [history, setHistory] = useState(true);
  const [notes, setNotes] = useState(false);
  const [stay, setStay] = useState(true);
  const [endNote, setEndNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  // A failed cancel shows under the Sent list (err shows only inside the sheets, which are closed then).
  const [cancelErr, setCancelErr] = useState<string | null>(null);
  // The field as it is now (read when a lookup answers) and the latest lookup: an answer for a code the field no
  // longer holds, or for an older lookup, is dropped, so the practice shown is always the one the handoff goes to.
  const current = useRef(code);
  current.current = code;
  const latest = useRef(0);
  if (!pro) return null;

  // The practice's own "Invite to become a client" is neither a referral received nor a handoff sent.
  const { received, sent } = journeyHandoffs(pro.handoffs, fid, pro.org.id, row.c.link.kind);
  const hist = pro.history;
  const grants = (hist?.grants ?? []).filter((g) => g.familyId === fid);
  const sourceName = (orgId: string) => grants.find((g) => g.sourceOrgId === orgId)?.sourceOrgName ?? t('journey.earlierPractice');
  const sessions = (hist?.sessions ?? []).filter((s) => s.familyId === fid).sort((a, b) => b.at.localeCompare(a.at));
  const tasks = (hist?.tasks ?? []).filter((s) => s.familyId === fid);
  const notesIn = (hist?.notes ?? []).filter((s) => s.familyId === fid);
  const msgs = (hist?.messages ?? []).filter((s) => s.familyId === fid);

  const editCode = (v: string) => {
    // Spaces, dashes and a pasted connect link come down to the code (as Our Professionals and onboarding do).
    const next = cleanCode(v);
    current.current = next;
    setCode(next);
    setTarget(null);
  };

  const lookUp = async () => {
    setErr(null);
    const typed = code;
    const c = cleanCode(typed);
    if (!live || !supabase) {
      const o = DEMO_TARGETS[c];
      setTarget(o ? { org: o, code: c } : null);
      if (!o) setErr(t('journey.demoCodes'));
      return;
    }
    const n = ++latest.current;
    setLooking(true);
    // A failed lookup (offline) says so, not "no practice matches".
    const { data, error } = await supabase.rpc('preview_org', { p_code: c }).then((r) => r, (e: unknown) => ({ data: null, error: e as Error }));
    if (n !== latest.current) return;
    setLooking(false);
    if (current.current !== typed) return;
    const found = previewOutcome(data, error, pro.org.id);
    setErr(found.err);
    setTarget(found.target ? { org: found.target, code: c } : null);
  };

  const send = async () => {
    if (!target) return;
    setBusy(true);
    setErr(null);
    try {
      if (live && supabase) {
        const { error } = await supabase.rpc('create_handoff', { p_family: fid, p_from_org: pro.org.id, p_to_code: target.code, p_note: note, p_history: history, p_notes: history && notes, p_end: !stay });
        if (error) throw new Error(error.message);
        // Sent: wait for the reload so the screen shows it; a reload that fails (offline) doesn't make it a failure.
        await refresh().catch(() => {});
      } else {
        const h: CareHandoff = { id: uid(), familyId: fid, fromOrgId: pro.org.id, toOrgId: target.org.id, fromOrgName: pro.org.brandName || pro.org.name, toOrgName: target.org.name, toOrgKind: target.org.kind, note: note.trim(), includeHistory: history, includeNotes: history && notes, endMyCare: !stay, status: 'pending', createdAt: new Date().toISOString() };
        update((s) => ({ ...s, handoffs: [h, ...(s.handoffs ?? [])] }));
      }
      setReferOpen(false);
      setTarget(null);
      setCode('');
      setNote('');
    } catch (e) {
      setErr(handoffError(e));
    } finally {
      setBusy(false);
    }
  };

  const cancel = async (h: CareHandoff) => {
    if (busy) return;
    if (live && supabase) {
      setBusy(true);
      setCancelErr(null);
      try {
        // Already decided by the family: reloads so the list shows what happened.
        const failed = await cancelSent(h.id, (id) => supabase!.rpc('cancel_handoff', { p_handoff: id }), refresh);
        if (!failed && h.kind === 'invite') noteOwnInvite(fid, pro.org.id, false);
        setCancelErr(failed);
      } finally {
        setBusy(false);
      }
    } else update((s) => ({ ...s, handoffs: (s.handoffs ?? []).map((x) => (x.id === h.id ? { ...x, status: 'cancelled' as const } : x)) }));
  };

  const complete = async () => {
    setBusy(true);
    setErr(null);
    try {
      if (live && supabase) {
        const { error } = await supabase.rpc('complete_care', { p_link: row.c.link.id, p_note: endNote });
        if (error) throw new Error(error.message);
        // Completed: wait for the reload; one that fails (offline) doesn't make it a failure. Then leave for the caseload
        // if this family's file is still in front — also once the ended link has dropped out of it (this tab is gone
        // then) — but not if the practice moved on to another screen meanwhile.
        const forFamily = fid;
        await refresh().catch(() => {});
        if (isFileShown(forFamily)) router.replace('/pro');
      } else {
        update((s) => ({ ...s, cases: s.cases.filter((c) => c.link.id !== row.c.link.id) }));
        router.replace('/pro');
      }
    } catch (e) {
      setErr(handoffError(e));
    } finally {
      setBusy(false);
    }
  };

  const statusColor = { pending: colors.sunrise, accepted: colors.sage, declined: colors.coral, cancelled: colors.muted };

  return (
    <View style={{ gap: space(4) }}>
      {offersReferAndComplete(row.c.link) ? (
        <Row style={{ flexWrap: 'wrap', gap: 8 }}>
          <Button icon="swap-horizontal" title={t('journey.refer')} onPress={() => { setErr(null); setCancelErr(null); setReferOpen(true); }} style={{ flexGrow: 1 }} />
          <Button kind="secondary" icon="ribbon" title={t('journey.complete')} onPress={() => { setErr(null); setCancelErr(null); setDoneOpen(true); }} style={{ flexGrow: 1 }} />
        </Row>
      ) : (
        // A 24-hour SOS session: the "Invite to become a client" card above is the way on (or its invite is waiting).
        <Small>{t(crisisJourneyKey(pro.handoffs, fid, pro.org.id, row.c.link.kind))}</Small>
      )}

      {received.map((h) => (
        <Card key={h.id} tint={colors.bridgeSoft} style={{ gap: space(2) }}>
          <Label>{t('journey.referredBy', { from: h.fromOrgName, date: fmtDay(dayKey(new Date(h.decidedAt ?? h.createdAt))) })}</Label>
          {h.note ? <Body>{h.note}</Body> : null}
          <Small>{h.includeHistory ? t('journey.historyIncluded') : t('journey.historyNotIncluded')}</Small>
        </Card>
      ))}

      {sent.length ? (
        <Section title={t('journey.sent')}>
          {sent.map((h) => (
            <Card key={h.id} style={{ gap: space(1.5) }}>
              <Row style={{ justifyContent: 'space-between' }}>
                <H2 style={{ fontSize: 15, flex: 1 }}>→ {h.toOrgName}</H2>
                <Pill text={t(`journey.status.${h.status}`)} color={statusColor[h.status]} />
              </Row>
              <Small>{fmtDay(dayKey(new Date(h.createdAt)))} · {tc(`kinds.${h.toOrgKind}`)}</Small>
              {h.status === 'pending' ? <Button small kind="ghost" title={t('journey.cancel')} disabled={busy} onPress={() => cancel(h)} /> : null}
            </Card>
          ))}
        </Section>
      ) : null}
      {cancelErr && !referOpen && !doneOpen ? <Small style={{ color: colors.coralDeep }}>{cancelErr}</Small> : null}

      <Section title={t('journey.earlierCare')}>
        {!grants.length && !sessions.length ? <Small>{t('journey.noHistory')}</Small> : null}
        {sessions.map((s) => (
          <Card key={s.id} style={{ gap: 4 }}>
            <Row style={{ justifyContent: 'space-between' }}>
              <Small style={{ fontWeight: '800', color: colors.ink, flex: 1 }}>{sourceName(s.orgId)}</Small>
              <Small>{fmtDay(dayKey(new Date(s.at)))}</Small>
            </Row>
            {s.summary ? <Small style={{ color: colors.ink }}>{s.summary}</Small> : <Small>{t(`sessionStatus.${s.status}`, { defaultValue: s.status })}</Small>}
          </Card>
        ))}
        {tasks.length ? (
          <Card style={{ gap: 4 }}>
            <Label>{t('journey.earlierTasks')}</Label>
            {tasks.map((x) => (
              <Row key={x.id} style={{ gap: 6 }}>
                <Ionicons name={x.doneAt ? 'checkbox' : 'square-outline'} size={15} color={x.doneAt ? colors.sage : colors.muted} />
                <Small style={{ flex: 1, color: colors.ink }}>{x.title} · {sourceName(x.orgId)}</Small>
              </Row>
            ))}
          </Card>
        ) : null}
        {notesIn.length ? (
          <Card tint={colors.plumSoft} style={{ gap: 4 }}>
            <Label>{t('journey.sharedNotes')}</Label>
            {notesIn.map((n) => (
              <Small key={n.id} style={{ color: colors.ink }}>
                {fmtDay(dayKey(new Date(n.createdAt)))} · {sourceName(n.orgId)}: {n.body}
              </Small>
            ))}
          </Card>
        ) : null}
        {msgs.length ? <Small>{t('journey.earlierMessages', { count: msgs.length })}</Small> : null}
      </Section>

      <Sheet visible={referOpen} onClose={() => setReferOpen(false)} title={t('journey.refer')}>
        <Body>{t('journey.referBody')}</Body>
        {!target ? (
          <>
            <Field label={t('journey.theirCode')} value={code} onChangeText={editCode} editable={!looking} autoCapitalize="characters" placeholder="ABCD1234" />
            {!live ? <Small>{t('journey.demoCodes')}</Small> : null}
            <Button title={tc('connect.lookUp')} icon="search" disabled={looking || cleanCode(code).length < 6} onPress={lookUp} />
          </>
        ) : (
          <>
            <View style={{ backgroundColor: colors.bridgeSoft, borderRadius: radius.md, padding: space(3), gap: 2 }}>
              <H2>{target.org.name}</H2>
              <Small>{tc(`kinds.${target.org.kind}`)}</Small>
            </View>
            <Field label={t('journey.note')} value={note} onChangeText={(v) => setNote(limitTyped(note, v, LIMITS.handoffNote))} multiline placeholder={t('journey.notePlaceholder')} style={{ minHeight: 120 }} />
            <Button small kind="ghost" icon="sparkles" title={t('journey.draftWithAi')} onPress={() => { setReferOpen(false); router.push({ pathname: '/pro/assistant', params: { family: fid, task: 'handoff' } }); }} />
            <Toggle title={t('journey.includeHistory')} body={t('journey.includeHistoryBody')} value={history} onChange={setHistory} />
            {history ? <Toggle title={t('journey.includeNotes')} body={t('journey.includeNotesBody')} value={notes} onChange={setNotes} /> : null}
            <Toggle title={t('journey.stay')} body={t('journey.stayBody')} value={stay} onChange={setStay} />
            <Small>{t('journey.familyApproves')}</Small>
            <Button title={busy ? t('common:actions.oneMoment') : t('journey.send')} icon="paper-plane" disabled={busy} onPress={send} />
            <Button kind="ghost" title={t('common:actions.cancel')} onPress={() => setTarget(null)} />
          </>
        )}
        {err ? <Small style={{ color: colors.coralDeep }}>{err}</Small> : null}
      </Sheet>

      {/* Stays open while completing: it leaves for the caseload once done. */}
      <Sheet visible={doneOpen} onClose={() => { if (!busy) setDoneOpen(false); }} title={t('journey.complete')}>
        <Intro icon="ribbon" color={colors.sage}>
          {t('journey.completeBody')}
        </Intro>
        <Field label={t('journey.completeNote')} value={endNote} onChangeText={(v) => setEndNote(limitTyped(endNote, v, LIMITS.careEndNote))} multiline placeholder={t('journey.completePlaceholder')} />
        {err ? <Small style={{ color: colors.coralDeep }}>{err}</Small> : null}
        <Button kind="success" icon="ribbon" title={busy ? t('common:actions.oneMoment') : t('journey.completeConfirm')} disabled={busy} onPress={complete} />
      </Sheet>
    </View>
  );
}
