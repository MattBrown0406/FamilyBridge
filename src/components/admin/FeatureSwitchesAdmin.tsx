import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { AdminLoading as Loading } from '@/components/admin/AdminLoading';
import { useAdminQuery } from '@/components/admin/useAdmin';
import { Body, Button, Card, Chips, H2, Label, Pill, Row, Small } from '@/components/ui';
import { useBusy } from '@/components/useBusy';
import { PRACTICE_SIDE, PROTECTED, SWITCH_DEFAULTS, SWITCH_KEYS, type SwitchKey } from '@/lib/featureSwitches';
import { familySettable, rowValue, setSwitch, stagesFor, switchRows, type SwitchTarget } from '@/lib/switchesAdmin';
import { useFamily } from '@/store/FamilyStore';
import { colors, space } from '@/theme';

type Choice = 'default' | 'on' | 'off';
const CHOICES: readonly Choice[] = ['default', 'on', 'off'];
const toChoice = (v: boolean | null): Choice => (v === null ? 'default' : v ? 'on' : 'off');
const fromChoice = (c: Choice): boolean | null => (c === 'default' ? null : c === 'on');

/**
 * The admin's feature switches (Settings): each switch for everyone and per stage, and the families with their own
 * setting. With `familyId`, only that family's own settings (the admin's family page). Saved through the admin-only
 * database functions (supabase/migrations/20261201000000_feature_switches.sql), on the record in Activity.
 */
export function FeatureSwitchesAdmin({ familyId }: { familyId?: string }) {
  const { t } = useTranslation('switches');
  const { mode } = useFamily();
  const demo = mode === 'adminDemo';
  const rows = useAdminQuery(() => (demo ? Promise.resolve(null) : switchRows()), [demo]);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const { busy, guard } = useBusy();

  if (demo) {
    return (
      <Card tint={colors.sunriseSoft} style={{ gap: space(1) }}>
        <Body style={{ fontWeight: '800' }}>{t('admin.title')}</Body>
        <Small style={{ color: colors.ink }}>{t('admin.demo')}</Small>
      </Card>
    );
  }
  if (!rows.data) return <Loading error={rows.error} reload={rows.reload} />;
  const data = rows.data;
  const change = (key: SwitchKey, target: SwitchTarget, c: Choice) =>
    guard(async () => {
      setMsg(null);
      try {
        await setSwitch(key, target, fromChoice(c));
        setMsg({ ok: true, text: t('admin.saved') });
      } catch (e) {
        setMsg({ ok: false, text: e instanceof Error ? e.message : String(e) });
      }
      await rows.reload();
    });
  const labels = (key: SwitchKey) => ({ default: t('admin.default', { value: SWITCH_DEFAULTS[key] ? t('admin.on') : t('admin.off') }), on: t('admin.on'), off: t('admin.off') });
  const picker = (key: SwitchKey, target: SwitchTarget, title: string) => (
    <View key={`${key}:${title}`} style={{ gap: 4 }}>
      <Small style={{ fontWeight: '700' }}>{title}</Small>
      <Chips options={CHOICES} value={toChoice(rowValue(data, key, target))} labels={labels(key)} disabled={busy} onChange={(c) => void change(key, target, c)} />
    </View>
  );
  // A family's page leaves out the switches only practices read (one setting for everyone, in Settings).
  const editable = SWITCH_KEYS.filter((k) => !PROTECTED.has(k) && (!familyId || familySettable(k, data, familyId)));
  const familyRows = data.filter((r) => r.scope === 'family');

  return (
    <View style={{ gap: space(2.5) }}>
      <Card style={{ gap: space(1) }}>
        <H2 style={{ fontSize: 16 }}>{t('admin.title')}</H2>
        <Small style={{ color: colors.ink }}>{familyId ? t('admin.familyBody') : t('admin.body')}</Small>
        {msg ? <Small style={{ color: msg.ok ? colors.sageDeep : colors.coralDeep }}>{msg.text}</Small> : null}
      </Card>
      {editable.map((key) => (
        <Card key={key} style={{ gap: space(2) }}>
          <Body style={{ fontWeight: '800' }}>{t(`admin.keys.${key}`, { defaultValue: key })}</Body>
          {familyId
            ? picker(key, { scope: 'family', family: familyId }, t('admin.family'))
            : [picker(key, { scope: 'global' }, t('admin.everyone')), ...stagesFor(key, data).map((stage) => picker(key, { scope: 'stage', stage }, t('admin.stage', { stage: t(`stages.${stage}`) })))]}
          {!familyId && PRACTICE_SIDE.has(key) ? <Small>{t('admin.practiceSide')}</Small> : null}
        </Card>
      ))}
      {familyId ? null : (
        <Card style={{ gap: space(1.5) }}>
          <Label>{t('admin.familyRows')}</Label>
          {familyRows.length === 0 ? <Small>{t('admin.noFamilyRows')}</Small> : null}
          {familyRows.map((r) => (
            <Row key={`${r.key}:${r.family}`} style={{ justifyContent: 'space-between', flexWrap: 'wrap', gap: 6 }}>
              <Small style={{ flex: 1 }}>{t('admin.familyRow', { family: r.familyName ?? r.family, value: `${t(`admin.keys.${r.key}`, { defaultValue: r.key })} · ${r.on ? t('admin.on') : t('admin.off')}` })}</Small>
              <Button small kind="ghost" icon="close" title={t('admin.clear')} disabled={busy} onPress={() => r.family && void change(r.key as SwitchKey, { scope: 'family', family: r.family }, 'default')} />
            </Row>
          ))}
        </Card>
      )}
      <Row style={{ flexWrap: 'wrap', gap: 6 }}>
        {[...PROTECTED].map((k) => (
          <Pill key={k} text={`${t(`admin.keys.${k}`)} · ${t('admin.always')}`} color={colors.coral} icon="medkit" />
        ))}
      </Row>
    </View>
  );
}
