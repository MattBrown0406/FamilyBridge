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
  useEffect(() => {
    let live = true;
    setUrl(null);
    if (photo) receiptUrl(photo, where).then((u) => live && setUrl(u), () => {});
    return () => {
      live = false;
    };
  }, [photo, mode, state.familyId]); // eslint-disable-line react-hooks/exhaustive-deps

  const attach = async (source: 'camera' | 'library') => {
    // The family the request is in: a photo picked or uploaded after a move to another family is not stored there.
    const fid = state.familyId;
    setErr(null);
    // A file that isn't a photo the receipts take (on the web) says so, instead of nothing happening.
    const uri = await pickReceipt(source).catch((e) => (e instanceof Error && e.message === 'unsupported' && setErr(t('common:errors.imageOnly')), null));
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

  if (photo) {
    return (
      <Row style={{ alignItems: 'flex-start' }}>
        {url ? (
          <Pressable accessibilityRole="button" accessibilityLabel={t('openPhoto')} onPress={() => Linking.openURL(url)}>
            <Image source={{ uri: url }} style={{ width: 64, height: 64, borderRadius: radius.sm, backgroundColor: colors.line }} />
          </Pressable>
        ) : (
          <View style={{ width: 64, height: 64, borderRadius: radius.sm, backgroundColor: colors.line }} />
        )}
        <Pill text={t('photoAttached')} color={colors.sage} icon="receipt" />
      </Row>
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
