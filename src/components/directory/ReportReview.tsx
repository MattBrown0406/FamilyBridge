import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, View } from 'react-native';
import { Small } from '@/components/ui';
import { blockReviewAuthor, reportReview } from '@/lib/directory';
import { colors } from '@/theme';

/**
 * Report a review or its reply (private details, abuse, something false): FamilyBridge's admin sees reported ones first
 * and may hide them. Never used to hide a review for being negative.
 */
export function ReportReview({ id, canBlock }: { id: string; canBlock?: boolean }) {
  const { t } = useTranslation('directory');
  const [state, setState] = useState<'idle' | 'busy' | 'done' | 'failed'>('idle');
  const [blocked, setBlocked] = useState<'no' | 'busy' | 'yes' | 'failed'>('no');
  if (blocked === 'yes') return <Small>{t('block.done')}</Small>;
  if (state === 'done') return <Small>{t('report.done')}</Small>;
  const block = canBlock ? (
    <Pressable
      accessibilityRole="button"
      disabled={blocked === 'busy'}
      onPress={async () => {
        setBlocked('busy');
        try {
          await blockReviewAuthor(id);
          setBlocked('yes');
        } catch {
          setBlocked('failed');
        }
      }}
    >
      <Small style={{ color: blocked === 'failed' ? colors.coralDeep : colors.muted, textDecorationLine: 'underline' }}>
        {blocked === 'failed' ? t('block.failed') : t('block.button')}
      </Small>
    </Pressable>
  ) : null;
  return (
    <View style={{ flexDirection: 'row', gap: 16, flexWrap: 'wrap' }}>
    {block}
    <Pressable
      accessibilityRole="button"
      disabled={state === 'busy'}
      onPress={async () => {
        setState('busy');
        try {
          await reportReview(id);
          setState('done');
        } catch {
          setState('failed');
        }
      }}
    >
      <Small style={{ color: state === 'failed' ? colors.coralDeep : colors.muted, textDecorationLine: 'underline' }}>
        {state === 'failed' ? t('report.failed') : t('report.button')}
      </Small>
    </Pressable>
    </View>
  );
}
