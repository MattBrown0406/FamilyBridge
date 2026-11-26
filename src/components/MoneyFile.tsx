import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Image, Linking, Platform, Pressable, View } from 'react-native';
import { Pill, Row, Small } from '@/components/ui';
import { isPdf } from '@/lib/moneyTypes';
import { receiptShown, receiptUrl } from '@/lib/receipts';
import { useFamily } from '@/store/FamilyStore';
import { colors, radius } from '@/theme';

/**
 * A money request's bill or receipt: a small photo (or a PDF chip) that opens the file. Only a path in this family's
 * receipts folder (or, in the demo, a file picked on this device or a bundled sample) is shown: an outside address
 * saved on a request is neither shown nor opened.
 */
export function MoneyFile({ path, label, pill, type }: { path: string | undefined; label: string; pill?: { text: string; color: string; icon?: 'receipt' | 'document-text' }; type?: string }) {
  const { t } = useTranslation('receipts');
  const { state, mode } = useFamily();
  const [url, setUrl] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const where = { demo: mode === 'demo', familyId: state.familyId };
  const file = receiptShown(path, where) ? path : undefined;
  // A PDF picked in a browser comes as a "blob:" address: its type, kept when it was picked, says it is one.
  const pdf = isPdf(file, type);
  // When the signed address was made: it lasts an hour, and the screen can stay open longer.
  const urlAt = useRef(0);
  useEffect(() => {
    let live = true;
    setUrl(null);
    if (file) receiptUrl(file, where).then((u) => { if (live) { urlAt.current = Date.now(); setUrl(u); } }, () => {});
    return () => {
      live = false;
    };
  }, [file, mode, state.familyId]); // eslint-disable-line react-hooks/exhaustive-deps

  // An address older than 50 minutes (or none yet, when the first one failed) is made again before opening. On the
  // web a window opened after that wait is outside the tap and a browser blocks it, so a blank one is opened in the
  // tap itself and sent to the new address once it is made (closed again if that fails).
  const open = async () => {
    if (!file) return;
    setErr(null);
    if (url && Date.now() - urlAt.current < 50 * 60e3) return void Linking.openURL(url).catch(() => {});
    let win: Window | null = null;
    if (Platform.OS === 'web' && typeof window !== 'undefined') {
      try {
        win = window.open('', '_blank');
        if (win) win.opener = null;
      } catch {
        win = null;
      }
    }
    const fresh = await receiptUrl(file, where).catch(() => null);
    if (!fresh) {
      win?.close();
      return setErr(t('openFailed'));
    }
    urlAt.current = Date.now();
    setUrl(fresh);
    if (win) win.location.href = fresh;
    else Linking.openURL(fresh).catch(() => {});
  };

  if (!file) return null;
  return (
    <View style={{ gap: 6 }}>
      <Row style={{ alignItems: 'flex-start', flexWrap: 'wrap' }}>
        {pdf ? (
          <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={open}>
            <Pill text={t('pdf')} color={colors.bridge} icon="document-text" />
          </Pressable>
        ) : url ? (
          <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={open}>
            <Image source={{ uri: url }} style={{ width: 64, height: 64, borderRadius: radius.sm, backgroundColor: colors.line }} />
          </Pressable>
        ) : (
          // Not signed yet, or the first signing failed: a tap signs it again (and says so if that fails too).
          <Pressable accessibilityRole="button" accessibilityLabel={label} onPress={open}>
            <View style={{ width: 64, height: 64, borderRadius: radius.sm, backgroundColor: colors.line }} />
          </Pressable>
        )}
        {pill ? <Pill text={pill.text} color={pill.color} icon={pill.icon ?? 'receipt'} /> : null}
      </Row>
      {err ? <Small style={{ color: colors.coralDeep }}>{err}</Small> : null}
    </View>
  );
}
