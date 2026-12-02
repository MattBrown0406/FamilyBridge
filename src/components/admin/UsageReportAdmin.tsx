import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { AdminLoading as Loading } from '@/components/admin/AdminLoading';
import { useAdminQuery } from '@/components/admin/useAdmin';
import { Body, Card, H2, Label, Small } from '@/components/ui';
import { usageReport } from '@/lib/switchesAdmin';
import { useFamily } from '@/store/FamilyStore';
import { colors, space } from '@/theme';

/** Matt's anonymous usage numbers (Settings): the funnel, week by week, and app versions. Counts of installs only. */
export function UsageReportAdmin() {
  const { t } = useTranslation('usage');
  const { mode } = useFamily();
  const demo = mode === 'adminDemo';
  const report = useAdminQuery(() => (demo ? Promise.resolve(null) : usageReport(8)), [demo]);
  const name = (n: string) => t(`admin.events.${n}`, { defaultValue: n });
  if (demo) {
    return (
      <Card tint={colors.sunriseSoft} style={{ gap: space(1) }}>
        <Body style={{ fontWeight: '800' }}>{t('admin.title')}</Body>
        <Small style={{ color: colors.ink }}>{t('admin.demo')}</Small>
      </Card>
    );
  }
  if (!report.data) return <Loading error={report.error} reload={report.reload} />;
  const r = report.data;
  const empty = !r.funnel.some((f) => f.installs > 0) && !r.weekly.length;
  return (
    <Card style={{ gap: space(1.5) }}>
      <H2 style={{ fontSize: 16 }}>{t('admin.title')}</H2>
      <Small style={{ color: colors.ink }}>{t('admin.body')}</Small>
      {empty ? (
        <Small>{t('admin.empty')}</Small>
      ) : (
        <View style={{ gap: space(1.5) }}>
          <Label>{t('admin.funnel')}</Label>
          {r.funnel.map((f) => (
            <Small key={f.name}>{t('admin.funnelRow', { step: f.step, name: name(f.name), installs: f.installs, installs30: f.installs30 })}</Small>
          ))}
          <Label>{t('admin.weekly')}</Label>
          {r.weekly.map((w) => (
            <Small key={`${w.week}:${w.name}`}>{t('admin.weekRow', { week: w.week, name: name(w.name), installs: w.installs })}</Small>
          ))}
          <Label>{t('admin.versions')}</Label>
          {r.versions.map((v) => (
            <Small key={`${v.version}:${v.platform}`}>{t('admin.versionRow', { version: v.version, platform: v.platform, installs: v.installs })}</Small>
          ))}
        </View>
      )}
    </Card>
  );
}
