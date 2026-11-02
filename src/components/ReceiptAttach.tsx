import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Image, Linking, Platform, Pressable, View } from 'react-native';
import { Button, Pill, Row, Small } from '@/components/ui';
import { forFamily } from '@/lib/familyGuard';
import { pickReceipt, receiptShown, receiptUrl, uploadReceipt } from '@/lib/receipts';
import { useFamily } from '@/store/FamilyStore';
import { colors, radius } from '@/theme';
import type { FinanceRequest } from '@/types';

/** Attach a photo of the receipt / proof of payment to an approved request. */
export function ReceiptAttach({ request }: { request: FinanceRequest }) {
  const { t } = useTranslation('receipts');
  const { state, mode, update } = useFamily();
  const [url, setUrl] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  // The family open now: a photo is only uploaded while the family it was picked for is still the open one.
  const familyNow = useRef(state.familyId);
  familyNow.current = state.familyId;
  const stillOpen = (fid: string | undefined) => () => familyNow.current === fid;

  // Only a path in this family's receipts folder (or, in the demo, a photo picked on this device) is a receipt: an
  // outside address saved in receipt_path is neither shown nor opened.
  const where = { demo: mode === 'demo', familyId: state.familyId };
  const photo = receiptShown(request.receiptPath, where) ? request.receiptPath : undefined;
  // When the signed address was made: it lasts an hour, and the screen can stay open longer.
  const urlAt = useRef(0);
  useEffect(() => {
    let live = true;
    setUrl(null);
    if (photo) receiptUrl(photo, where).then((u) => { if (live) { urlAt.current = Date.now(); setUrl(u); } }, () => {});
    return () => {
      live = false;
    };
  }, [photo, mode, state.familyId]); // eslint-disable-line react-hooks/exhaustive-deps

  const attach = async (source: 'camera' | 'library') => {
    // The family the request is in: a photo picked or uploaded after a move to another family is not stored there.
    const fid = state.familyId;
    setErr(null);
    // A file that isn't a photo the receipts take (on the web), or the camera not allowed, says so instead of nothing happening.
    const uri = await pickReceipt(source).catch((e) => {
      const m = e instanceof Error ? e.message : '';
      if (m === 'unsupported') setErr(t('common:errors.imageOnly'));
      else if (m === 'camera-denied') setErr(t('cameraDenied'));
      return null;
    });
    if (!uri || !stillOpen(fid)()) return;
    setBusy(true);
    try {
      // Checked again inside, after the photo is read and right before the upload. A move during the upload itself
      // still uploads; the write below is then dropped (a known, narrow window).
      const path = mode === 'synced' && fid ? await uploadReceipt(fid, request.id, uri, stillOpen(fid)) : uri;
      if (path === null) return;
      update(forFamily(fid, (s) => ({ ...s, financeRequests: s.financeRequests.map((r) => (r.id === request.id ? { ...r, receiptPath: path, receiptConfirmed: true } : r)) })));
    } catch {
      setErr(t('uploadFailed'));
    } finally {
      setBusy(false);
    }
  };

  const confirmWithoutPhoto = () => update((s) => ({ ...s, financeRequests: s.financeRequests.map((r) => (r.id === request.id ? { ...r, receiptConfirmed: true } : r)) }));

  // An address older than 50 minutes is made again before opening (one opened at once keeps a browser's tap-to-open).
  const openPhoto = async () => {
    if (!photo) return;
    setErr(null);
    if (url && Date.now() - urlAt.current < 50 * 60e3) return void Linking.openURL(url).catch(() => {});
    const fresh = await receiptUrl(photo, where).catch(() => null);
    if (!fresh) return setErr(t('openFailed'));
    urlAt.current = Date.now();
    setUrl(fresh);
    Linking.openURL(fresh).catch(() => {});
  };

  if (photo) {
    return (
      <View style={{ gap: 6 }}>
      <Row style={{ alignItems: 'flex-start' }}>
        {url ? (
          <Pressable accessibilityRole="button" accessibilityLabel={t('openPhoto')} onPress={openPhoto}>
            <Image source={{ uri: url }} style={{ width: 64, height: 64, borderRadius: radius.sm, backgroundColor: colors.line }} />
          </Pressable>
        ) : (
          <View style={{ width: 64, height: 64, borderRadius: radius.sm, backgroundColor: colors.line }} />
        )}
        <Pill text={t('photoAttached')} color={colors.sage} icon="receipt" />
      </Row>
      {err ? <Small style={{ color: colors.coral }}>{err}</Small> : null}
      </View>
    );
  }
  if (request.receiptConfirmed) return <Pill text={t('confirmedNoPhoto')} color={colors.sage} icon="checkmark-circle" />;

  return (
    <View style={{ gap: 6 }}>
      <Row style={{ flexWrap: 'wrap', gap: 8 }}>
        {Platform.OS !== 'web' ? <Button small kind="secondary" icon="camera" title={busy ? t('uploading') : t('takePhoto')} disabled={busy} onPress={() => attach('camera')} /> : null}
        <Button small kind="secondary" icon="image" title={busy ? t('uploading') : t('choosePhoto')} disabled={busy} onPress={() => attach('library')} />
        <Button small kind="ghost" title={t('confirmNoPhoto')} onPress={confirmWithoutPhoto} />
      </Row>
      {err ? <Small style={{ color: colors.coral }}>{err}</Small> : null}
    </View>
  );
}
