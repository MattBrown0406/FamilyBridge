import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { Body, Button, Card, Field, H2, Pill, Row, Sheet, Small } from '@/components/ui';
import { cancelSent, inviteFailure, noteOwnInvite, pendingToPractice, waitingAtPractice } from '@/lib/handoffs';
import { uid } from '@/lib/id';
import { LIMITS, limitTyped } from '@/lib/limits';
import { serverNowMs } from '@/lib/serverClock';
import { supabase } from '@/lib/supabase';
import { useFamily } from '@/store/FamilyStore';
import { usePro } from '@/store/ProStore';
import type { CaseRow } from '@/store/useCaseload';
import { colors, space } from '@/theme';

/** On a 24-hour SOS family: one tap to invite them to continue as ongoing clients. */
export function InviteToPractice({ row }: { row: CaseRow }) {
  const { t } = useTranslation('pro');
  const { mode } = useFamily();
  const { pro, update, refresh } = usePro();
  const [open, setOpen] = useState(false);
  const [note, setNote] = useState(t('invite.defaultNote'));
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [cancelErr, setCancelErr] = useState<string | null>(null);
  if (!pro) return null;
  const fid = row.c.link.familyId;
  // Any pending handoff to this practice (its own invite, or another practice's referral, which only the server's
  // 'already pending' reveals) blocks a new invite. Read before the kind check so an ongoing link clears what was remembered.
  const pending = waitingAtPractice(pro.handoffs, fid, pro.org.id, row.c.link.kind);
  if (row.c.link.kind !== 'crisis') return null;
  // This practice's own pending invite can be cancelled here (it isn't listed under "Handoffs you sent").
  const ownInvite = (() => {
    const h = pendingToPractice(pro.handoffs, fid, pro.org.id);
    return h && h.kind === 'invite' && h.fromOrgId === pro.org.id ? h : undefined;
  })();
  const hoursLeft = Math.max(0, Math.ceil((new Date(row.c.link.expiresAt ?? 0).getTime() - serverNowMs()) / 3600e3));

  const send = async () => {
    setBusy(true);
    setErr(null);
    try {
      if (mode === 'pro' && supabase) {
        const { error } = await supabase.rpc('invite_to_practice', { p_family: fid, p_org: pro.org.id, p_note: note });
        if (error) throw new Error(error.message);
        // The invites already listed are earlier ones: they never count as this one decided.
        noteOwnInvite(fid, pro.org.id, true, Date.now(), pro.handoffs);
        // Sent: wait for the reload so the screen shows it; a reload that fails (offline) doesn't make it a failure.
        await refresh().catch(() => {});
      } else {
        const name = pro.org.brandName || pro.org.name;
        update((s) => ({ ...s, handoffs: [{ id: uid(), familyId: fid, fromOrgId: s.org.id, toOrgId: s.org.id, fromOrgName: name, toOrgName: name, toOrgKind: s.org.kind, note: note.trim(), includeHistory: false, includeNotes: false, endMyCare: false, status: 'pending', createdAt: new Date().toISOString(), kind: 'invite' }, ...(s.handoffs ?? [])] }));
      }
      setOpen(false);
    } catch (e) {
      const f = inviteFailure(e, { familyId: fid, orgId: pro.org.id, handoffs: pro.handoffs });
      setErr(f.text);
      // Already invited, referred or a client: reload so the card shows it.
      if (f.reload) await refresh().catch(() => {});
    } finally {
      setBusy(false);
    }
  };

  const cancelInvite = async () => {
    if (busy || !ownInvite) return;
    setCancelErr(null);
    if (mode === 'pro' && supabase) {
      setBusy(true);
      try {
        // On success it reloads, so the card offers the invite button again; already decided reloads too.
        const failed = await cancelSent(ownInvite.id, (id) => supabase!.rpc('cancel_handoff', { p_handoff: id }), refresh);
        if (!failed) noteOwnInvite(fid, pro.org.id, false);
        setCancelErr(failed);
      } finally {
        setBusy(false);
      }
    } else update((s) => ({ ...s, handoffs: (s.handoffs ?? []).map((x) => (x.id === ownInvite.id ? { ...x, status: 'cancelled' as const } : x)) }));
  };

  return (
    <Card tint={colors.coralSoft} style={{ gap: space(2) }}>
      <Row style={{ justifyContent: 'space-between' }}>
        <H2 style={{ fontSize: 15, flex: 1 }}>{t('invite.sosTitle')}</H2>
        <Pill text={t('invite.hoursLeft', { count: hoursLeft })} color={colors.coral} icon="time" />
      </Row>
      {pending ? (
        <>
          <Small style={{ color: colors.ink }}>{t(pending.kind === 'invite' ? 'invite.pending' : 'invite.pendingReferral')}</Small>
          {ownInvite ? <Button small kind="ghost" title={busy ? t('common:actions.oneMoment') : t('common:actions.cancel')} disabled={busy} onPress={cancelInvite} /> : null}
        </>
      ) : (
        <>
          <Small style={{ color: colors.ink }}>{t('invite.sosBody')}</Small>
          <Button icon="person-add" title={t('invite.button')} onPress={() => { setErr(null); setCancelErr(null); setOpen(true); }} />
        </>
      )}
      {cancelErr ? <Small style={{ color: colors.coralDeep }}>{cancelErr}</Small> : null}
      <Sheet visible={open} onClose={() => setOpen(false)} title={t('invite.button')}>
        <Body>{t('invite.sheetBody')}</Body>
        <Field label={t('invite.note')} value={note} onChangeText={(v) => setNote(limitTyped(note, v, LIMITS.handoffNote))} multiline style={{ minHeight: 100 }} />
        <View style={{ gap: 4 }}>
          <Small>{t('invite.billing')}</Small>
          <Small>{t('invite.capacity')}</Small>
        </View>
        {err ? <Small style={{ color: colors.coralDeep }}>{err}</Small> : null}
        <Button title={busy ? t('common:actions.oneMoment') : t('invite.send')} icon="paper-plane" disabled={busy} onPress={send} />
      </Sheet>
    </Card>
  );
}
