import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, Platform, View } from 'react-native';
import { Button, Card, Field, Row, Small } from '@/components/ui';
import { pickFiles, pickPhotos, type DocFile } from '@/lib/docAi';
import { colors, space } from '@/theme';

/** Photo / library / PDF / paste — the ways a family can hand a document to the AI. */
export function DocSource({ onFiles, onText, busy, allowText = true, pastePlaceholder, onPicking }: { onPicking?: (picking: boolean) => void; onFiles: (f: DocFile[]) => void; onText?: (t: string) => void; busy: boolean; allowText?: boolean; pastePlaceholder?: string }) {
  const { t } = useTranslation('aftercare');
  const [pasting, setPasting] = useState(false);
  const [text, setText] = useState('');
  const [err, setErr] = useState('');
  const run = async (fn: () => Promise<DocFile[]>) => {
    setErr('');
    onPicking?.(true);
    try {
      const f = await fn();
      if (f.length) onFiles(f);
    } catch (e) {
      // A choice that can't all be read says why (never a silent nothing): too many files, one that isn't a photo or a PDF,
      // or the camera not allowed.
      const m = e instanceof Error ? e.message : '';
      setErr(m === 'camera-denied' ? t('source.cameraDenied') : m === 'too-big' ? t('source.tooBig') : m === 'too-many' ? t('common:errors.docTooLong') : m === 'unsupported' ? t('common:errors.docUnreadable') : t('source.failed'));
    } finally {
      onPicking?.(false);
    }
  };
  if (busy)
    return (
      <Card style={{ alignItems: 'center', gap: space(2), paddingVertical: space(6) }}>
        <ActivityIndicator color={colors.bridge} />
        <Small>{t('source.reading')}</Small>
      </Card>
    );
  return (
    <View style={{ gap: space(2) }}>
      <Row style={{ flexWrap: 'wrap', gap: 8 }}>
        {Platform.OS !== 'web' ? <Button small icon="camera" title={t('source.camera')} onPress={() => run(() => pickPhotos(true))} /> : null}
        <Button small kind="secondary" icon="images" title={t('source.photos')} onPress={() => run(() => pickPhotos(false))} />
        <Button small kind="secondary" icon="document-attach" title={t('source.pdf')} onPress={() => run(pickFiles)} />
        {allowText && onText ? <Button small kind="ghost" icon="clipboard" title={t('source.paste')} onPress={() => setPasting((p) => !p)} /> : null}
      </Row>
      {pasting && onText ? (
        <View style={{ gap: space(2) }}>
          <Field value={text} onChangeText={setText} multiline placeholder={pastePlaceholder ?? t('source.pastePlaceholder')} style={{ minHeight: 120 }} />
          <Button small title={t('source.read')} disabled={text.trim().length < 20} onPress={() => onText(text.trim())} />
        </View>
      ) : null}
      {err ? <Small style={{ color: colors.coralDeep }}>{err}</Small> : null}
    </View>
  );
}
