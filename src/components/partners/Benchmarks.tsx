import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Body, Button, Card, Chips, H2, Label, Row, Section, Small } from '@/components/ui';
import { monthKey } from '@/lib/familyPrograms';
import { measures, showMetric, type Results } from '@/lib/partnerPrograms';
import { supabase } from '@/lib/supabase';
import { space } from '@/theme';
import type { Panel } from './usePartner';

export function Benchmarks({ panel }: { panel: Panel }) {
  const { t } = useTranslation('partners');
  const [offset, set] = useState(0);
  const [site, choose] = useState('');
  const [report, show] = useState<{ key: string; current: Results; previous: Results }>();
  const [failed, fail] = useState(false);
  const sites = [...new Set(panel.data.roster.map((r) => r.site).filter(Boolean))].sort();
  const day = new Date().toISOString().slice(0, 10);
  const month = monthKey(day, offset);
  const previous = monthKey(day, offset - 1);
  const key = JSON.stringify([month, panel.org, site]);
  const { org, demo } = panel;
  useEffect(() => {
    let active = true;
    const fetchMonth = async (m: string) => {
      if (demo) return {};
      if (!supabase) throw new Error();
      const r = await supabase.rpc('program_benchmarks', { p_org: org, p_period: m + '-01', p_site: site || null });
      if (r.error) throw r.error;
      return r.data as Results;
    };
    fail(false);
    Promise.all([fetchMonth(month), fetchMonth(previous)])
      .then(([current, prior]) => {
        if (active) show({ key, current, previous: prior });
      })
      .catch(() => {
        if (active) fail(true);
      });
    return () => {
      active = false;
    };
  }, [org, demo, key, month, previous, site, panel.data]);
  return (
    <Section title={t('outcomes')}>
      <Small>{t('method')}</Small>
      {sites.length ? (
        <Chips options={['', ...sites]} labels={{ '': t('allSites') }} value={site} onChange={choose} />
      ) : null}
      <Row wrap>
        <Button small kind="secondary" title={t('earlier')} disabled={offset <= -11} onPress={() => set(offset - 1)} />
        <H2>{month}</H2>
        <Button small kind="secondary" title={t('later')} disabled={offset >= 0} onPress={() => set(offset + 1)} />
      </Row>
      {failed ? (
        <Small>{t('failed')}</Small>
      ) : report?.key === key ? (
        measures.map((metric) => (
          <Card key={metric} style={{ gap: space(1) }}>
            <Label>{t('metric.' + metric)}</Label>
            <H2>{showMetric(report.current, metric, 'practice')}</H2>
            <Body>
              {previous} · {showMetric(report.previous, metric, 'practice')}
            </Body>
            <Small>
              {t('peer')} · {showMetric(report.current, metric, 'peers')}
            </Small>
          </Card>
        ))
      ) : (
        <Small>{t('loading')}</Small>
      )}
      <Small>{t('definition')}</Small>
    </Section>
  );
}
