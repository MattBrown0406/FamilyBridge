import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { Pill, Small } from '@/components/ui';
import { fmtDay, money } from '@/lib/dates';
import { amountGap } from '@/lib/moneyTypes';
import { colors } from '@/theme';
import type { FinanceRequest, MoneyCheck } from '@/types';

/** The reason codes there is wording for (supabase/functions/_shared/moneyCheck.ts REVIEW_REASONS). */
const KNOWN_REASONS = [
  'unreadable', 'not_a_bill', 'not_a_receipt', 'looks_edited', 'looks_made', 'screen_not_paper', 'not_live_photo',
  'amount_unclear', 'amount_higher', 'amount_lower', 'asks_more_than_bill',
  'date_unclear', 'date_before_approval', 'date_too_early', 'date_future', 'date_after_request', 'bill_old',
  'business_fit', 'items_to_look_at', 'same_as_earlier',
];
const NOT_CHECKED = ['no_consent', 'ai_unavailable', 'daily_limit', 'file_unreadable'];

/**
 * What the AI's check of a bill or receipt says, for the family. The AI only points things out ("This needs a look"),
 * in fixed, kind words: it never decides and never calls anything fake. A check the AI didn't make, or one not back
 * yet, says so: it is never shown as looking OK.
 */
export function moneyCheckLines(request: Pick<FinanceRequest, 'amount'>, check: MoneyCheck | undefined, kind: 'proof' | 'receipt', t: (k: string, o?: Record<string, unknown>) => string) {
  if (!check) return { title: t('check.checking'), tone: 'muted' as const, lines: [] as string[] };
  const reasons = check.reasons ?? [];
  if (check.verdict === 'looks_ok') return { title: t(kind === 'proof' ? 'check.looksOkProof' : 'check.looksOkReceipt'), tone: 'ok' as const, lines: [] };
  if (check.verdict === 'not_checked') {
    const why = reasons.find((r) => NOT_CHECKED.includes(r));
    const lines = [why ? t(`check.notCheckedWhy.${why}`) : null, reasons.includes('same_as_earlier') ? t('check.reasons.same_as_earlier') : null].filter((x): x is string => !!x);
    return { title: t('check.notChecked'), tone: 'muted' as const, lines };
  }
  const gap = amountGap(request, check.seen?.total);
  const lines = reasons.map((r) =>
    KNOWN_REASONS.includes(r) ? t(`check.reasons.${r}`, { gap: gap === null ? '' : money(Math.abs(gap)) }) : t('check.reasons.other'),
  );
  return { title: t('check.needsLook'), tone: 'look' as const, lines: lines.length ? [...new Set(lines)] : [t('check.reasons.other')] };
}

export function MoneyCheckNote({ request, check, kind }: { request: Pick<FinanceRequest, 'amount'>; check: MoneyCheck | undefined; kind: 'proof' | 'receipt' }) {
  const { t } = useTranslation('finances');
  const { title, tone, lines } = moneyCheckLines(request, check, kind, t);
  const color = tone === 'ok' ? colors.sage : tone === 'look' ? colors.sunrise : colors.muted;
  const seen = check?.seen;
  const read = seen && check?.verdict !== 'not_checked'
    ? [seen.total !== null && seen.total !== undefined ? money(seen.total) : null, seen.date ? fmtDay(seen.date) : null, seen.business].filter(Boolean).join(' · ')
    : '';
  return (
    <View style={{ gap: 4 }}>
      <Pill text={title} color={color} icon={tone === 'ok' ? 'checkmark-circle' : tone === 'look' ? 'eye' : 'help-circle'} />
      {lines.map((l) => (
        <Small key={l}>{l}</Small>
      ))}
      {read ? <Small>{t('check.read', { what: read })}</Small> : null}
      {check?.sample ? <Small style={{ fontStyle: 'italic' }}>{t('check.sample')}</Small> : null}
      {tone === 'look' ? <Small style={{ color: colors.muted }}>{t('check.aiFlags')}</Small> : null}
    </View>
  );
}
