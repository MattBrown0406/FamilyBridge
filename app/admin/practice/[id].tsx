import { Stack, router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, Switch, Text, View } from 'react-native';
import { DangerConfirm } from '@/components/admin/DangerConfirm';
import { useAdminQuery } from '@/components/admin/useAdmin';
import { Avatar, Body, Button, Card, Chips, H2, Label, Pill, Row, Screen, Section, Small } from '@/components/ui';
import { dayKey, fmtDay, fmtWhen } from '@/lib/dates';
import { colors, space } from '@/theme';

const PLANS = ['none', 'solo', 'practice', 'organization'] as const;

const oneYearFrom = (d: Date) => {
  const x = new Date(Math.max(d.getTime(), Date.now()));
  x.setFullYear(x.getFullYear() + 1);
  return x.toISOString();
};

export default function AdminPractice() {
  const { t } = useTranslation('admin');
  const { id } = useLocalSearchParams<{ id: string }>();
  const { data: p, error, reload, api } = useAdminQuery((a) => a.practice(id), [id]);
  const [msg, setMsg] = useState<string | null>(null);
  const act = async (fn: () => Promise<void>) => {
    setMsg(null);
    try {
      await fn();
      await reload();
    } catch (e) {
      setMsg(e instanceof Error ? e.message : String(e));
    }
  };
  if (!p) return <Screen>{error ? <Small style={{ color: colors.coral }}>{error}</Small> : <ActivityIndicator color={colors.ink} />}</Screen>;
  const wl = !!p.whiteLabelUntil && new Date(p.whiteLabelUntil).getTime() > Date.now();
  const planOn = !!p.plan && p.plan !== 'none' && !!p.planUntil && new Date(p.planUntil).getTime() > Date.now();

  return (
    <Screen>
      <Stack.Screen options={{ title: p.name }} />
      <Card style={{ gap: 6 }}>
        <H2>{p.name}</H2>
        <Small>
          {t(`pro:kinds.${p.kind}`)} · {t('created', { day: fmtDay(dayKey(new Date(p.createdAt))) })}
        </Small>
        <Row style={{ gap: 16, flexWrap: 'wrap', marginTop: 4 }}>
          <View>
            <Label>{t('connectCode')}</Label>
            <Text selectable style={{ fontSize: 18, fontWeight: '900', letterSpacing: 2, color: colors.ink }}>{p.connectCode}</Text>
          </View>
          <View>
            <Label>{t('staffCode')}</Label>
            <Text selectable style={{ fontSize: 18, fontWeight: '900', letterSpacing: 2, color: colors.ink }}>{p.staffCode}</Text>
          </View>
        </Row>
        <Button small kind="secondary" icon="refresh" title={t('regenerateCodes')} onPress={() => act(() => api.run({ action: 'practice.regenerateCodes', id: p.id }))} />
        <Small>{t('regenerateNote')}</Small>
      </Card>

      <Card tint={p.isCrisisLine ? colors.coralSoft : undefined} style={{ gap: 6 }}>
        <Row style={{ alignItems: 'flex-start' }}>
          <View style={{ flex: 1, gap: 2 }}>
            <Body style={{ fontWeight: '800' }}>{t('crisisLineToggle')}</Body>
            <Small style={{ color: colors.ink }}>{t('crisisLineBody')}</Small>
          </View>
          <Switch accessibilityLabel={t('crisisLineToggle')} value={p.isCrisisLine} onValueChange={(v) => act(() => api.run({ action: 'practice.crisisLine', id: p.id, value: v }))} />
        </Row>
      </Card>

      <Card style={{ gap: 8 }}>
        <Body style={{ fontWeight: '800' }}>{t('planTitle')}</Body>
        <Small style={{ color: colors.ink }}>
          {planOn ? t('planOn', { plan: t(`plans.${p.plan}`), date: fmtDay(p.planUntil!.slice(0, 10)) }) : t('planOff')}
        </Small>
        <Chips options={PLANS} value={planOn ? (p.plan as (typeof PLANS)[number]) : 'none'} onChange={(v) => act(() => api.run({ action: 'practice.plan', id: p.id, plan: v, until: v === 'none' ? null : oneYearFrom(new Date(planOn && p.plan === v ? p.planUntil! : Date.now())) }))} labels={Object.fromEntries(PLANS.map((x) => [x, t(`plans.${x}`)]))} />
        {planOn ? <Button small kind="secondary" icon="add" title={t('planExtend')} onPress={() => act(() => api.run({ action: 'practice.plan', id: p.id, plan: p.plan!, until: oneYearFrom(new Date(p.planUntil!)) }))} /> : null}
        <Small>{t('planNote')}</Small>
      </Card>

      <Card tint={wl ? colors.bridgeSoft : undefined} style={{ gap: 8 }}>
        <Row style={{ alignItems: 'flex-start' }}>
          <View style={{ flex: 1, gap: 2 }}>
            <Body style={{ fontWeight: '800' }}>{t('whiteLabelToggle')}</Body>
            <Small style={{ color: colors.ink }}>{wl ? t('whiteLabelOn', { date: fmtDay(p.whiteLabelUntil!.slice(0, 10)) }) : t('whiteLabelBody')}</Small>
          </View>
          <Switch accessibilityLabel={t('whiteLabelToggle')} value={wl} onValueChange={(v) => act(() => api.run({ action: 'practice.whiteLabel', id: p.id, until: v ? oneYearFrom(new Date()) : null }))} />
        </Row>
        {wl ? <Button small kind="secondary" icon="add" title={t('whiteLabelExtend')} onPress={() => act(() => api.run({ action: 'practice.whiteLabel', id: p.id, until: oneYearFrom(new Date(p.whiteLabelUntil!)) }))} /> : null}
        <Small>{p.brandPrimary || p.brandLogoPath ? t('whiteLabelBranded', { name: p.brandName || p.name }) : t('whiteLabelNoBrand')}</Small>
      </Card>

      <Section title={t('staff')}>
        {p.staff.map((s) => (
          <Card key={s.id} style={{ gap: 8, borderColor: s.status === 'pending' ? colors.sunrise : colors.line }}>
            <Row>
              <Avatar member={{ id: s.id, name: s.name, role: 'professional', relation: '', color: colors.bridgeDeep }} />
              <View style={{ flex: 1 }}>
                <Body style={{ fontWeight: '800' }}>{s.name}</Body>
                <Small>
                  {s.title ? `${s.title} · ` : ''}
                  {s.email ?? ''}
                </Small>
              </View>
            </Row>
            <Row style={{ flexWrap: 'wrap', gap: 6 }}>
              <Pill text={t(`roleStaff.${s.role}`)} color={colors.plum} />
              {s.status === 'pending' ? <Pill text={t('pending')} color={colors.sunrise} icon="hourglass" /> : null}
              {s.banned ? <Pill text={t('disabled')} color={colors.coral} icon="ban" /> : null}
            </Row>
            <Row style={{ flexWrap: 'wrap', gap: 8 }}>
              {s.status === 'pending' ? <Button small kind="success" icon="checkmark" title={t('approve')} onPress={() => act(() => api.run({ action: 'staff.update', id: s.id, status: 'active' }))} /> : null}
              {s.role === 'staff' ? (
                <Button small kind="secondary" icon="star" title={t('makeOwner')} onPress={() => act(() => api.run({ action: 'staff.update', id: s.id, role: 'owner' }))} />
              ) : (
                <Button small kind="secondary" title={t('makeStaff')} onPress={() => act(() => api.run({ action: 'staff.update', id: s.id, role: 'staff' }))} />
              )}
              <Button small kind="ghost" icon="person-remove" title={t('removeStaff')} onPress={() => act(() => api.run({ action: 'staff.remove', id: s.id }))} />
            </Row>
          </Card>
        ))}
      </Section>

      <Section title={t('connectedFamilies', { count: p.families.length })}>
        {p.families.length === 0 ? <Small>{t('noneConnected')}</Small> : null}
        {p.families.map((f) => (
          <Card key={f.linkId} style={{ gap: 4 }}>
            <Row style={{ justifyContent: 'space-between' }}>
              <Body style={{ fontWeight: '700', flex: 1 }} >{f.name}</Body>
              <Pill text={f.kind === 'crisis' ? t('crisisSession') : t(`linkStatus.${f.status}`)} color={f.status === 'active' ? colors.sage : colors.muted} />
            </Row>
            {f.expiresAt ? <Small>{t('endsAt', { when: fmtWhen(f.expiresAt) })}</Small> : null}
            <Button small kind="ghost" title={t('openFamily')} onPress={() => router.push({ pathname: '/admin/family/[id]', params: { id: f.familyId } })} />
          </Card>
        ))}
      </Section>

      {msg ? <Small style={{ color: colors.coral }}>{msg}</Small> : null}
      <Section title={t('dangerZone')}>
        <DangerConfirm label={t('deletePractice')} expected={p.name} body={t('deletePracticeBody')} onConfirm={async (typed) => { await api.run({ action: 'practice.delete', id: p.id, confirm: typed }); router.back(); }} />
      </Section>
    </Screen>
  );
}
