import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { Pill, Small } from '@/components/ui';
import { fmtDay, money } from '@/lib/dates';
import { amountGap, everFlagged } from '@/lib/moneyTypes';
import { colors } from '@/theme';
import type { FinanceRequest, MoneyCheck } from '@/types';

/** The reason codes there is wording for (supabase/functions/_shared/moneyCheck.ts REVIEW_REASONS). */
const KNOWN_REASONS = [
  'unreadable', 'not_a_bill', 'not_a_receipt', 'looks_edited', 'looks_made', 'screen_not_paper', 'not_live_photo',
  'amount_unclear', 'amount_higher', 'amount_lower', 'asks_more_than_bill',
  'date_unclear', 'date_before_approval', 'date_too_early', 'date_future', 'date_after_request', 'bill_old',
  'business_fit', 'items_to_look_at', 'same_as_earlier', 'instructions_in_file',
];
const NOT_CHECKED = ['no_consent', 'ai_unavailable', 'daily_limit', 'file_unreadable'];

/**
 * What the AI's check of a bill or receipt says, for the family. The AI only points things out ("This needs a look"),
 * in fixed, kind words: it never decides and never calls anything fake. A check the AI didn't make, or one not back
 * yet, says so: it is never shown as looking OK.
 */
type CheckRequest = Pick<FinanceRequest, 'amount'> & Partial<Pick<FinanceRequest, 'receiptSource' | 'receiptCheck' | 'receiptChecks'>>;

export function moneyCheckLines(request: CheckRequest, check: MoneyCheck | undefined, kind: 'proof' | 'receipt', t: (k: string, o?: Record<string, unknown>) => string) {
  if (!check) return { title: t('check.checking'), tone: 'muted' as const, lines: [] as string[] };
  const reasons = check.reasons ?? [];
  // A receipt the AI found nothing in clears the lock by itself only as a live camera photo never flagged before;
  // otherwise (a screenshot, a file, an older app, an earlier flag) the AI's note is advice and a parent confirms.
  const parentConfirms = kind === 'receipt' && (request.receiptSource !== 'camera' || everFlagged(request));
  if (check.verdict === 'looks_ok') return { title: t(kind === 'proof' ? 'check.looksOkProof' : parentConfirms ? 'check.looksOkParent' : 'check.looksOkReceipt'), tone: 'ok' as const, lines: [] };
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

export function MoneyCheckNote({ request, check, kind }: { request: CheckRequest; check: MoneyCheck | undefined; kind: 'proof' | 'receipt' }) {
  const { t } = useTranslation('finances');
  const { title, tone, lines } = moneyCheckLines(request, check, kind, t);
  const color = tone === 'ok' ? colors.sage : tone === 'look' ? colors.sunrise : colors.muted;
  const seen = check?.seen;
  // What is printed on it (never "the AI read"); the business only when it fits what was asked for.
  const onIt = seen && check?.verdict !== 'not_checked'
    ? [seen.total !== null && seen.total !== undefined ? money(seen.total) : null, seen.date ? fmtDay(seen.date) : null].filter(Boolean).join(' · ')
    : '';
  const name = seen && check?.verdict !== 'not_checked' ? seen.business : null;
  return (
    <View style={{ gap: 4 }}>
      <Pill text={title} color={color} icon={tone === 'ok' ? 'checkmark-circle' : tone === 'look' ? 'eye' : 'help-circle'} />
      {lines.map((l) => (
        <Small key={l}>{l}</Small>
      ))}
      {onIt ? <Small>{t('check.onIt', { what: onIt })}</Small> : null}
      {name ? <Small>{t('check.nameOnIt', { name })}</Small> : null}
      {check?.sample ? <Small style={{ fontStyle: 'italic' }}>{t('check.sample')}</Small> : null}
      {tone === 'look' ? <Small style={{ color: colors.muted }}>{t('check.aiFlags')}</Small> : null}
    </View>
  );
}
