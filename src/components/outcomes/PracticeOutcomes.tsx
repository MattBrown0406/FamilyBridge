import type { TFunction } from 'i18next';
import { useTranslation } from 'react-i18next';
import { Body, Card, Label, Small } from '@/components/ui';
import type { PracticeProof } from '@/lib/outcomes7';
import { space } from '@/theme';

const pct = (rate: number | null) => (rate === null ? '–' : `${Math.round(rate * 100)}%`);

/** The practice report's three outcome lines (alignment trend, lines held, treatment started), as sentences. */
export function proofLines(p: PracticeProof, t: TFunction): string[] {
  const a = p.alignment;
  const l = p.lines;
  const tr = p.treatment;
  return [
    a.families
      ? t('outcomes:pro.alignment', { families: a.families, median: a.medianScore === null ? '–' : Math.round(a.medianScore), improved: a.improved, worse: a.worse })
      : t('outcomes:pro.alignmentNone'),
    l.held + l.broken ? t('outcomes:pro.lines', { held: l.held, total: l.held + l.broken, rate: pct(l.rate), families: l.families }) : t('outcomes:pro.linesNone'),
    tr.started === null
      ? t('outcomes:pro.treatmentUnknown', { inCare: tr.inCare, families: tr.families })
      : t('outcomes:pro.treatment', { started: tr.started, inCare: tr.inCare, families: tr.families }),
  ];
}

/** The outcomes card on the practice's monthly report (app/pro/report.tsx). */
export function ProofLines({ proof }: { proof: PracticeProof }) {
  const { t } = useTranslation('outcomes');
  return (
    <Card style={{ gap: space(1.5) }}>
      <Label>{t('pro.title')}</Label>
      {proofLines(proof, t).map((line) => (
        <Body key={line}>{line}</Body>
      ))}
      <Small>{t('pro.footnote')}</Small>
    </Card>
  );
}
