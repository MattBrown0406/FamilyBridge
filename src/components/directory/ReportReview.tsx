import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable } from 'react-native';
import { Small } from '@/components/ui';
import { reportReview } from '@/lib/directory';
import { colors } from '@/theme';

/**
 * Report a review or its reply (private details, abuse, something false): FamilyBridge's admin sees reported ones first
 * and may hide them. Never used to hide a review for being negative.
 */
export function ReportReview({ id }: { id: string }) {
  const { t } = useTranslation('directory');
  const [state, setState] = useState<'idle' | 'busy' | 'done' | 'failed'>('idle');
  if (state === 'done') return <Small>{t('report.done')}</Small>;
  return (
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
  );
}
