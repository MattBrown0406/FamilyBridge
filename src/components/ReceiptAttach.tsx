import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Platform, View } from 'react-native';
import { MoneyCheckNote, moneyCheckLines } from '@/components/MoneyCheckNote';
import { MoneyFile } from '@/components/MoneyFile';
import { Body, Button, Field, Pill, Row, Small } from '@/components/ui';
import { dayKey } from '@/lib/dates';
import { friendlyError } from '@/lib/errors';
import { forFamily } from '@/lib/familyGuard';
import { locksNewRequests, receiptScreenshotOk, receiptSourcesOn, receiptState, requesterCanSend, sendsForThem } from '@/lib/moneyTypes';
import { notifyFamily } from '@/lib/notify';
import { checkWithRetry, markSaving, pickMoneyFile, uploadReceipt } from '@/lib/receipts';
import { moneyApprovers } from '@/lib/scores';
import { supabase } from '@/lib/supabase';
import { useFamily } from '@/store/FamilyStore';
import { colors } from '@/theme';
import type { FamilyState, FinanceRequest, MoneyCheck, ReceiptSource } from '@/types';

/** A parent's decision on a receipt (the server's money_receipt_action). */
export type ReceiptAction = 'accept' | 'retake' | 'unlock';

/**
 * The demo's stand-in for the AI: a made-up "looks OK", marked as a sample. Nothing in the demo is uploaded or read by
 * the AI.
 */
export const sampleCheck = (r: Pick<FinanceRequest, 'amount'>, now = new Date()): MoneyCheck =>
  ({ verdict: 'looks_ok', reasons: [], seen: { total: r.amount, date: dayKey(now), business: null }, sample: true });

/** A parent's decision, done on the phone (the demo): what money_receipt_action does on the server. */
export function decideLocally(s: FamilyState, requestId: string, action: ReceiptAction, by: string, note: string | undefined, now = new Date().toISOString()): FamilyState {
  const r = s.financeRequests.find((x) => x.id === requestId);
  if (!r || r.status !== 'approved') return s;
  const financeRequests = s.financeRequests.map((x) => {
    if (action === 'accept' && x.id === requestId && !x.receiptAcceptedAt) {
      return { ...x, receiptAcceptedBy: by, receiptAcceptedAt: now, receiptConfirmed: true, receiptRetakeBy: undefined, receiptRetakeAt: undefined };
    }
    if (action === 'retake' && x.id === requestId && x.receiptPath && !x.receiptAcceptedAt) return { ...x, receiptRetakeBy: by, receiptRetakeAt: now };
    // Unlock: every receipt this person owes now is let go, and this one.
    if (action === 'unlock' && x.requesterId === r.requesterId && !x.receiptWaivedAt && !x.receiptAcceptedAt && (x.id === requestId || locksNewRequests(x, s.financeRules))) {
      return { ...x, receiptWaivedBy: by, receiptWaivedAt: now, receiptWaiveNote: note?.trim().slice(0, 300) || undefined };
    }
    return x;
  });
  return { ...s, financeRequests };
}

/**
 * The receipt for an approved request: what is owed, what was sent and what the AI's check says, the buttons to send it
 * (a live camera photo for in-person purchases; a bill's may also be a screenshot or file), and, for a parent or partner
 * who didn't ask, Accept receipt / Ask for a new photo / Unlock new requests. The person who asked can never accept
 * their own receipt or unlock themselves (the server refuses it too).
 */
export function ReceiptAttach({ request }: { request: FinanceRequest }) {
  const { t } = useTranslation('receipts');
  const { t: tf } = useTranslation('finances');
  const { state, me, member, mode, update, save, poll } = useFamily();
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const [unlocking, setUnlocking] = useState(false);
  const [note, setNote] = useState('');
  // The family open now: a file is only uploaded while the family it was picked for is still the open one.
  const familyNow = useRef(state.familyId);
  familyNow.current = state.familyId;
  const stillOpen = (fid: string | undefined) => () => familyNow.current === fid;

  const synced = mode === 'synced';
  const approvers = moneyApprovers(state.members, !synced);
  const iDecide = approvers.some((a) => a.id === me.id) && me.id !== request.requesterId;
  // The family's only parent or partner, on her own request (the other one left): nobody else can ever accept this
  // receipt or unlock her, and she can't delete the request or turn the rule off while it is owed. She may let it go
  // herself, kept with who, when and why like any unlock. Never the person in recovery, and never "accept" (the server's
  // money_receipt_action goes by the same rule).
  const soleApprover = me.id === request.requesterId && me.role !== 'recovery' && approvers.length === 1 && approvers[0].id === me.id;
  const asker = member(request.requesterId);
  // The person who asked sends it; so may a parent (who may have paid the bill), or anyone for a member with no account
  // (exactly who guard_finance_request and the money-proof function allow).
  const canSend = me.id === request.requesterId || approvers.some((a) => a.id === me.id) || sendsForThem(asker);
  const st = receiptState(request);
  const legacy = st === 'none';
  const final = st === 'accepted' || st === 'unlocked';
  const name = (id: string | undefined) => member(id ?? '')?.name;

  // The web can't promise a live photo: a receipt that must be one is sent from the phone app.
  // In a browser (the only app on Android) an in-person purchase's receipt is a photo a parent always confirms.
  const web = Platform.OS === 'web';
  const sources = receiptSourcesOn(request.category, web);
  const webPhoto = web && !receiptScreenshotOk(request.category);

  const attach = async (source: ReceiptSource) => {
    // The family the request is in: a file picked or uploaded after a move to another family is not stored there.
    const fid = state.familyId;
    setErr(null);
    // A file that isn't one the receipts take, one too big, or the camera not allowed says so instead of nothing happening.
    const picked = await pickMoneyFile(source).catch((e) => {
      const m = e instanceof Error ? e.message : '';
      if (m === 'unsupported') setErr(t('fileOnly'));
      else if (m === 'too-large') setErr(t('tooLarge'));
      else if (m === 'camera-denied') setErr(t('cameraDenied'));
      return null;
    });
    if (!picked || !stillOpen(fid)()) return;
    if (!synced) {
      // The demo: the picked file is shown as it is, with a sample verdict. Nothing is uploaded or sent to the AI.
      update(forFamily(fid, (s) => ({ ...s, financeRequests: s.financeRequests.map((r) => (r.id === request.id ? { ...r, receiptPath: picked.uri, receiptFileType: picked.contentType, receiptSource: picked.source, receiptRetakeBy: undefined, receiptRetakeAt: undefined, receiptCheck: r.receiptOwed ? sampleCheck(r) : undefined } : r)) })));
      return;
    }
    setBusy(true);
    try {
      // Checked again inside, after the file is read and right before the upload. A move during the upload itself
      // still uploads; the write below is then dropped (a known, narrow window).
      const path = fid ? await uploadReceipt(fid, request.id, picked.uri, stillOpen(fid), { ext: picked.ext, contentType: picked.contentType }) : null;
      if (path === null) return;
      markSaving(request.id, true);
      const refused = await save(forFamily(fid, (s) => ({ ...s, financeRequests: s.financeRequests.map((r) => (r.id === request.id ? { ...r, receiptPath: path, receiptSource: picked.source } : r)) })));
      markSaving(request.id, false);
      if (refused) return setErr(friendlyError(refused));
      // The AI's check is saved on the request; it shows with the next read (a failure stays "not checked by AI").
      if (request.receiptOwed) void checkWithRetry(request.id, 'receipt', path).then((asked) => { if (asked) void poll({ afterWrite: true }); });
    } catch (e) {
      setErr(e instanceof Error && e.message === 'too-large' ? t('tooLarge') : t('uploadFailed'));
    } finally {
      markSaving(request.id, false);
      setBusy(false);
    }
  };

  const decide = async (action: ReceiptAction) => {
    setErr(null);
    const text = action === 'unlock' ? note : undefined;
    if (!synced) {
      update((s) => decideLocally(s, request.id, action, me.id, text));
      setUnlocking(false);
      setNote('');
      return;
    }
    if (!supabase) return;
    setBusy(true);
    const { error } = await supabase
      // The receipt the parent is looking at: a newer one that arrived meanwhile is refused ("take a look first").
      .rpc('money_receipt_action', { p_request: request.id, p_action: action, p_note: text?.trim() || null, p_path: action === 'unlock' ? null : request.receiptPath ?? null })
      .then((r) => r, (e: unknown) => ({ error: { message: String(e) } }));
    setBusy(false);
    if (error) {
      setErr(friendlyError(error.message));
      // A new photo arrived (or something changed): show what is there now.
      return void poll({ afterWrite: true });
    }
    setUnlocking(false);
    setNote('');
    // The person whose receipt it is hears how it was decided (accepted, a new photo, or free to ask again): until now
    // they only found out by opening Money. The server sends it to them alone, once per decision.
    // (Not for her own unlock: there is nobody else to tell.)
    if (me.id !== request.requesterId) notifyFamily('finance_receipt_decision', request.id);
    await poll({ afterWrite: true });
  };

  const statePill =
    st === 'accepted' ? { text: name(request.receiptAcceptedBy) ? t('state.accepted', { name: name(request.receiptAcceptedBy) }) : t('state.acceptedSomeone'), color: colors.sage }
    : st === 'unlocked' ? { text: name(request.receiptWaivedBy) ? t('state.unlocked', { name: name(request.receiptWaivedBy) }) : t('state.unlockedSomeone'), color: colors.bridge }
    : st === 'owed' ? { text: t('state.owed'), color: colors.coral }
    : st === 'retake' ? { text: t('state.retake'), color: colors.coral }
    : st === 'looks_ok' ? { text: t('state.looks_ok'), color: colors.sage }
    // The note below already says "Looks OK to the AI — a parent confirms": the pill only says it was sent.
    : st === 'looks_ok_parent' ? { text: t('sent'), color: colors.sage }
    : st === 'needs_look' ? { text: t('state.needs_look'), color: colors.sunrise }
    : st === 'not_checked' ? { text: t('state.not_checked'), color: colors.muted }
    : st === 'checking' ? { text: t('state.checking'), color: colors.muted }
    : request.receiptPath ? { text: t('photoAttached'), color: colors.sage }
    : request.receiptConfirmed ? { text: t('confirmedNoPhoto'), color: colors.sage }
    : null;
  // The buttons (and the "take it in the phone app" note) are for whoever may send the receipt: the person who asked,
  // someone sending it for a member with no account, or a parent or partner who didn't ask (they may have paid the
  // vendor and hold the receipt). Only while one is still needed: none sent yet, or a parent asked for a new photo
  // (never under a receipt already sent, so a flagged one can't be swapped until then).
  const sender = me.id === request.requesterId || (sendsForThem(asker) && canSend) || iDecide;
  const showSend = sender && !final && (legacy ? !request.receiptPath : requesterCanSend(request));
  // Earlier photos' checks, for whoever decides: "Earlier photo: This needs a look — …".
  const earlier = iDecide ? (request.receiptChecks ?? []).filter((c) => c.path !== request.receiptPath || st === 'retake') : [];
  const earlierLine = (c: NonNullable<FinanceRequest['receiptCheck']>) => {
    const l = moneyCheckLines(request, c, 'receipt', tf);
    return tf('check.earlier', { what: [l.title, ...l.lines].join(' ') });
  };
  // A check of an earlier file says nothing about the one there now.
  const currentCheck = request.receiptCheck && (!request.receiptCheck.path || request.receiptCheck.path === request.receiptPath) ? request.receiptCheck : undefined;
  const decides = iDecide && !final && (!legacy || (!request.receiptPath && !request.receiptConfirmed));
  // Only while the receipt still keeps her from asking again.
  const selfUnlock = soleApprover && !final && !legacy && locksNewRequests(request, state.financeRules);
  const label = (s: ReceiptSource) => (busy ? t('uploading') : s === 'camera' ? (request.receiptPath ? t('sendNew') : t('takePhoto')) : s === 'web_photo' ? t('chooseWebPhoto') : s === 'library' ? t('chooseScreenshot') : t('chooseFile'));

  return (
    <View style={{ gap: 6 }}>
      {request.receiptPath ? <MoneyFile path={request.receiptPath} type={request.receiptFileType} label={t('openPhoto')} pill={statePill ?? undefined} /> : statePill ? <Pill text={statePill.text} color={statePill.color} icon="receipt" /> : null}
      {request.receiptPath && !legacy && st !== 'retake' ? <MoneyCheckNote request={request} check={currentCheck} kind="receipt" /> : null}
      {earlier.map((c, i) => (
        <Small key={`${c.path ?? ''}-${i}`}>{earlierLine(c)}</Small>
      ))}
      {!legacy && !final && me.id === request.requesterId && !showSend && request.receiptPath && !soleApprover ? <Small>{t('waitingParent')}</Small> : null}
      {st === 'retake' ? <Small>{name(request.receiptRetakeBy) ? t('retakeAsked', { name: name(request.receiptRetakeBy) }) : t('retakeAskedSomeone')}</Small> : null}
      {st === 'unlocked' && request.receiptWaiveNote ? <Small>{t('waivedNote', { note: request.receiptWaiveNote })}</Small> : null}
      {showSend ? (
        <>
          {!legacy && st === 'owed' ? <Small>{t('owedHint')}</Small> : null}
          <Small>{webPhoto ? t('webPhotoNote') : receiptScreenshotOk(request.category) ? t('screenshotOk') : t('liveOnly')}</Small>
          <Row style={{ flexWrap: 'wrap', gap: 8 }}>
            {sources.map((s) => (
              <Button key={s} small kind="secondary" icon={s === 'camera' ? 'camera' : s === 'library' || s === 'web_photo' ? 'image' : 'document'} title={label(s)} disabled={busy} onPress={() => attach(s)} />
            ))}
          </Row>
        </>
      ) : null}
      {decides || selfUnlock ? (
        unlocking ? (
          <View style={{ gap: 6 }}>
            <Body>{selfUnlock ? t('unlockSelfConfirm') : t('unlockConfirm', { name: asker?.name ?? '' })}</Body>
            <Field label={t('unlockNote')} value={note} onChangeText={setNote} placeholder={t('unlockNotePlaceholder')} maxLength={300} />
            <Row style={{ flexWrap: 'wrap', gap: 8 }}>
              <Button small kind="primary" icon="lock-open" title={t('unlock')} disabled={busy} onPress={() => decide('unlock')} />
              <Button small kind="ghost" title={t('cancel')} disabled={busy} onPress={() => { setUnlocking(false); setNote(''); }} />
            </Row>
          </View>
        ) : selfUnlock ? (
          <View style={{ gap: 6 }}>
            <Small>{t('unlockSelfWhy')}</Small>
            <Button small kind="ghost" icon="lock-open" title={t('unlock')} disabled={busy} onPress={() => setUnlocking(true)} style={{ alignSelf: 'flex-start' }} />
          </View>
        ) : (
          <Row style={{ flexWrap: 'wrap', gap: 8 }}>
            <Button small kind="success" icon="checkmark" title={request.receiptPath ? t('accept') : t('acceptNoReceipt')} disabled={busy} onPress={() => decide('accept')} />
            {request.receiptPath && st !== 'retake' && !legacy ? <Button small kind="secondary" icon="camera-reverse" title={t('retake')} disabled={busy} onPress={() => decide('retake')} /> : null}
            {!legacy ? <Button small kind="ghost" icon="lock-open" title={t('unlock')} disabled={busy} onPress={() => setUnlocking(true)} /> : null}
          </Row>
        )
      ) : null}
      {err ? <Small style={{ color: colors.coralDeep }}>{err}</Small> : null}
    </View>
  );
}
