import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { Body, Button, Card, Field, H2, Pill, Row, Sheet, Small } from '@/components/ui';
import { inviteFailure, waitingAtPractice } from '@/lib/handoffs';
import { uid } from '@/lib/id';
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
  if (!pro) return null;
  const fid = row.c.link.familyId;
  // Any pending handoff to this practice (its own invite, or another practice's referral, which only the server's
  // 'already pending' reveals) blocks a new invite. Read before the kind check so an ongoing link clears what was remembered.
  const pending = waitingAtPractice(pro.handoffs, fid, pro.org.id, row.c.link.kind);
  if (row.c.link.kind !== 'crisis') return null;
  const hoursLeft = Math.max(0, Math.ceil((new Date(row.c.link.expiresAt ?? 0).getTime() - Date.now()) / 3600e3));

  const send = async () => {
    setBusy(true);
    setErr(null);
    try {
      if (mode === 'pro' && supabase) {
        const { error } = await supabase.rpc('invite_to_practice', { p_family: fid, p_org: pro.org.id, p_note: note });
        if (error) throw new Error(error.message);
        await refresh();
      } else {
        const name = pro.org.brandName || pro.org.name;
        update((s) => ({ ...s, handoffs: [{ id: uid(), familyId: fid, fromOrgId: s.org.id, toOrgId: s.org.id, fromOrgName: name, toOrgName: name, toOrgKind: s.org.kind, note: note.trim(), includeHistory: false, includeNotes: false, endMyCare: false, status: 'pending', createdAt: new Date().toISOString(), kind: 'invite' }, ...(s.handoffs ?? [])] }));
      }
      setOpen(false);
    } catch (e) {
      const f = inviteFailure(e, { familyId: fid, orgId: pro.org.id });
      setErr(f.text);
      // Already invited, referred or a client: reload so the card shows it.
      if (f.reload) await refresh().catch(() => {});
    } finally {
      setBusy(false);
    }
  };

  return (
    <Card tint={colors.coralSoft} style={{ gap: space(2) }}>
      <Row style={{ justifyContent: 'space-between' }}>
        <H2 style={{ fontSize: 15, flex: 1 }}>{t('invite.sosTitle')}</H2>
        <Pill text={t('invite.hoursLeft', { count: hoursLeft })} color={colors.coral} icon="time" />
      </Row>
      {pending ? (
        <Small style={{ color: colors.ink }}>{t(pending.kind === 'invite' ? 'invite.pending' : 'invite.pendingReferral')}</Small>
      ) : (
        <>
          <Small style={{ color: colors.ink }}>{t('invite.sosBody')}</Small>
          <Button icon="person-add" title={t('invite.button')} onPress={() => { setErr(null); setOpen(true); }} />
        </>
      )}
      <Sheet visible={open} onClose={() => setOpen(false)} title={t('invite.button')}>
        <Body>{t('invite.sheetBody')}</Body>
        <Field label={t('invite.note')} value={note} onChangeText={setNote} multiline style={{ minHeight: 100 }} />
        <View style={{ gap: 4 }}>
          <Small>{t('invite.billing')}</Small>
          <Small>{t('invite.capacity')}</Small>
        </View>
        {err ? <Small style={{ color: colors.coral }}>{err}</Small> : null}
        <Button title={busy ? t('common:actions.oneMoment') : t('invite.send')} icon="paper-plane" disabled={busy} onPress={send} />
      </Sheet>
    </Card>
  );
}
