import { Stack, router, useLocalSearchParams } from 'expo-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, Text, View } from 'react-native';
import { ConfirmSwitch } from '@/components/admin/ConfirmSwitch';
import { DangerConfirm } from '@/components/admin/DangerConfirm';
import { useAdminQuery } from '@/components/admin/useAdmin';
import { AdminLoading } from '@/components/admin/AdminLoading';
import { Avatar, Body, Button, Card, Chips, H2, Label, Pill, Row, Screen, Section, Small } from '@/components/ui';
import { adminLinkExpired, adminLinkLive } from '@/lib/adminLinks';
import { dayKey, fmtDay, fmtWhen } from '@/lib/dates';
import { colors, space } from '@/theme';
import { BILLING_PERIODS, PERIOD_MONTHS, PLAN_PRICES, type BillingPeriod } from '@/types';
import { ConfirmButton } from '@/components/ConfirmButton';
import { useBusy } from '@/components/useBusy';
import { PLAN_GRACE_MS } from '@/lib/chatRelease';

const PLANS = ['none', 'solo', 'practice', 'organization'] as const;
const FAMILY_PAGE = 50;

/** `months` after the later of `d` and now — a new grant or an extension by one billing period. */
const monthsFrom = (d: Date, months: number) => {
  const x = new Date(Math.max(d.getTime(), Date.now()));
  const day = x.getDate();
  x.setDate(1);
  x.setMonth(x.getMonth() + months);
  // Jan 31 + 1 month is Feb 28/29, not Mar 3.
  x.setDate(Math.min(day, new Date(x.getFullYear(), x.getMonth() + 1, 0).getDate()));
  return x.toISOString();
};
const usd = (n: number) => `$${n.toLocaleString('en-US')}`;

export default function AdminPractice() {
  const { t } = useTranslation('admin');
  const { id } = useLocalSearchParams<{ id: string }>();
  const { data: p, error, reload, api } = useAdminQuery((a) => a.practice(id), [id]);
  const [msg, setMsg] = useState<string | null>(null);
  // A refused crisis-line change (only one practice can be it) shows under its switch, not at the foot of the page.
  const [crisisMsg, setCrisisMsg] = useState<string | null>(null);
  const [periodChoice, setPeriodChoice] = useState<BillingPeriod | null>(null);
  const [confirmNone, setConfirmNone] = useState(false);
  // A practice can have thousands of connected families: show them a page at a time.
  const [shownFamilies, setShownFamilies] = useState(FAMILY_PAGE);
  // One change at a time (a double tap on Extend added two periods); the buttons wait until the page has reloaded.
  const { busy, guard, isBusy } = useBusy();
  const act = (fn: () => Promise<void>) =>
    guard(async () => {
      setMsg(null);
      try {
        await fn();
        await reload();
      } catch (e) {
        setMsg(e instanceof Error ? e.message : String(e));
      }
    });
  // A failed read or a deleted record: Try again, and Back so the screen isn't a dead end.
  // Named from the start: without a title of its own the bar shows the screen's file name ("practice/[id]") while the
  // record is read, and for good when it can't be.
  if (!p) return <Screen><Stack.Screen options={{ title: t('practiceTitle') }} /><AdminLoading error={error} reload={reload} back /></Screen>;
  // On through the 3 days to renew after a lapse (as the server counts it), so a lapsed plan can still be removed.
  const planOn = !!p.plan && p.plan !== 'none' && !!p.planUntil && new Date(p.planUntil).getTime() + PLAN_GRACE_MS > Date.now();
  const paidPlan = planOn ? (p.plan as Exclude<(typeof PLANS)[number], 'none'>) : null;
  // The period a new grant or extension uses: what's recorded, or what the admin just picked (annual by default).
  const period: BillingPeriod = periodChoice ?? p.billingPeriod ?? 'annual';
  const setPlan = (plan: (typeof PLANS)[number], confirmed = false) => {
    // While another change runs, a tap changes nothing (not even the open "Remove plan?" card).
    if (isBusy()) return;
    // Tapping the current plan does nothing (it used to add a free period); removing a paid plan asks first.
    if (plan === (paidPlan ?? 'none')) return;
    if (plan === 'none' && paidPlan && !confirmed) return setConfirmNone(true);
    setConfirmNone(false);
    return act(() =>
      api.run({
        action: 'practice.plan',
        id: p.id,
        plan,
        until: plan === 'none' ? null : monthsFrom(new Date(planOn && p.plan === plan ? p.planUntil! : Date.now()), PERIOD_MONTHS[period]),
        period: plan === 'none' ? null : period,
      }),
    );
  };
  const setPeriod = (v: BillingPeriod) => {
    // While another change runs the tap is ignored, so Extend and the prices don't switch to a period never saved.
    if (isBusy()) return;
    // No active plan: only the period a new grant will use. An active plan: the choice follows the save (recording
    // how it's paid doesn't change its dates), so a failed save doesn't leave Extend on an unsaved period.
    if (!paidPlan) return setPeriodChoice(v);
    void act(async () => {
      await api.run({ action: 'practice.plan', id: p.id, plan: paidPlan, until: p.planUntil!, period: v });
      setPeriodChoice(v);
    });
  };

  return (
    <Screen>
      <Stack.Screen options={{ title: p.name }} />
      <Card style={{ gap: 6 }}>
        <H2>{p.name}</H2>
        <Small>
          {t(`pro:kinds.${p.kind}`)} · {t('created', { day: fmtDay(dayKey(new Date(p.createdAt))) })}
        </Small>
        <Row style={{ gap: 16, flexWrap: 'wrap', marginTop: 4 }}>
          <View style={{ flexShrink: 1, maxWidth: '100%' }}>
            <Label>{t('connectCode')}</Label>
            <Text selectable style={{ fontSize: 18, fontWeight: '900', letterSpacing: 2, color: colors.ink }}>{p.connectCode}</Text>
          </View>
          <View style={{ flexShrink: 1, maxWidth: '100%' }}>
            <Label>{t('staffCode')}</Label>
            <Text selectable style={{ fontSize: 18, fontWeight: '900', letterSpacing: 2, color: colors.ink }}>{p.staffCode}</Text>
          </View>
        </Row>
        <ConfirmButton kind="secondary" icon="refresh" disabled={busy} title={t('regenerateCodes')} message={t('confirm.regenerate')} onConfirm={() => act(() => api.run({ action: 'practice.regenerateCodes', id: p.id }))} />
        <Small>{t('regenerateNote')}</Small>
      </Card>

      <Card tint={p.isCrisisLine ? colors.coralSoft : undefined} style={{ gap: 6 }}>
        <ConfirmSwitch
          title={t('crisisLineToggle')}
          body={t('crisisLineBody')}
          value={p.isCrisisLine}
          disabled={busy}
          messageOn={t('confirm.crisisLineOn', { name: p.name })}
          messageOff={t('confirm.crisisLineOff', { name: p.name })}
          onConfirm={(v) =>
            guard(async () => {
              setCrisisMsg(null);
              try {
                await api.run({ action: 'practice.crisisLine', id: p.id, value: v });
                await reload();
              } catch (e) {
                setCrisisMsg(e instanceof Error ? e.message : String(e));
              }
            })
          }
        />
        {crisisMsg ? <Small style={{ color: colors.coralDeep }}>{crisisMsg}</Small> : null}
      </Card>

      <Card style={{ gap: 8 }}>
        <Body style={{ fontWeight: '800' }}>{t('planTitle')}</Body>
        <Small style={{ color: colors.ink }}>
          {paidPlan ? t('planOn', { plan: t(`plans.${paidPlan}`), date: fmtDay(dayKey(new Date(p.planUntil!))) }) : t('planOff')}
        </Small>
        {p.billing ? (
          <Small style={{ color: p.billing.status === 'past_due' || p.billing.status === 'manual' ? colors.coralDeep : colors.ink }}>
            {t(`billingSource.${p.billing.source}`)} · {t(`billingStatus.${p.billing.status}`)}
            {p.billing.note ? ` — ${p.billing.note}` : ''}
          </Small>
        ) : null}
        {paidPlan ? <Small style={{ color: colors.ink }}>{p.billingPeriod ? t(`perPeriod.${p.billingPeriod}`, { price: usd(PLAN_PRICES[paidPlan][p.billingPeriod]) }) : t('billingUnset')}</Small> : null}
        <Chips
          options={PLANS}
          value={paidPlan ?? 'none'}
          onChange={(v) => setPlan(v)}
          disabled={busy}
          labels={Object.fromEntries(PLANS.map((x) => [x, x === 'none' ? t('plans.none') : `${t(`plans.${x}`)} · ${usd(PLAN_PRICES[x][period])}`]))}
        />
        {confirmNone ? (
          <Card tint={colors.coralSoft} style={{ gap: space(2) }}>
            <Small style={{ color: colors.ink }}>{t('confirm.removePlan')}</Small>
            <Row style={{ gap: 8 }}>
              <Button small kind="danger" title={t('confirm.removePlanYes')} disabled={busy} onPress={() => setPlan('none', true)} />
              <Button small kind="ghost" title={t('common:actions.cancel')} onPress={() => setConfirmNone(false)} />
            </Row>
          </Card>
        ) : null}
        <Label>{t('billingTitle')}</Label>
        <Chips options={BILLING_PERIODS} value={paidPlan ? p.billingPeriod ?? null : period} onChange={setPeriod} disabled={busy} labels={Object.fromEntries(BILLING_PERIODS.map((x) => [x, t(`periods.${x}`)]))} />
        {paidPlan ? <Button small kind="secondary" icon="add" title={t(`planExtend.${period}`)} disabled={busy} onPress={() => act(() => api.run({ action: 'practice.plan', id: p.id, plan: paidPlan, until: monthsFrom(new Date(p.planUntil!), PERIOD_MONTHS[period]), period }))} /> : null}
        <Small>{t('planNote')}</Small>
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
              {s.status === 'pending' ? <Button small kind="success" icon="checkmark" title={t('approve')} disabled={busy} onPress={() => act(() => api.run({ action: 'staff.update', id: s.id, status: 'active' }))} /> : null}
              {s.role === 'staff' ? (
                <ConfirmButton kind="secondary" icon="star" title={t('makeOwner')} message={t('confirm.makeOwner', { name: s.name })} disabled={busy} onConfirm={() => act(() => api.run({ action: 'staff.update', id: s.id, role: 'owner' }))} />
              ) : (
                <ConfirmButton kind="secondary" title={t('makeStaff')} message={t('confirm.makeStaff', { name: s.name })} disabled={busy} onConfirm={() => act(() => api.run({ action: 'staff.update', id: s.id, role: 'staff' }))} />
              )}
              <ConfirmButton icon="person-remove" disabled={busy} title={t('removeStaff')} message={t('confirm.removeStaff', { name: s.name })} onConfirm={() => act(() => api.run({ action: 'staff.remove', id: s.id }))} />
            </Row>
          </Card>
        ))}
      </Section>

      {/* Only families connected now: disconnected links and SOS sessions that ran out stay in the list, marked as such. */}
      <Section title={t('connectedFamilies', { count: p.families.filter((f) => adminLinkLive(f)).length })}>
        {p.families.length === 0 ? <Small>{t('noneConnected')}</Small> : null}
        {p.families.slice(0, shownFamilies).map((f) => (
          <Card key={f.linkId} style={{ gap: 4 }}>
            <Row style={{ justifyContent: 'space-between' }}>
              <Body style={{ fontWeight: '700', flex: 1 }} >{f.name}</Body>
              <Pill text={f.kind !== 'crisis' ? t(`linkStatus.${f.status}`) : adminLinkLive(f) ? t('crisisSession') : t('crisisSessionEnded')} color={adminLinkLive(f) ? colors.sage : colors.muted} />
            </Row>
            {f.expiresAt && adminLinkLive(f) ? <Small>{t('endsAt', { when: fmtWhen(f.expiresAt) })}</Small> : null}
            {f.expiresAt && adminLinkExpired(f) ? <Small>{t('endedAt', { when: fmtWhen(f.expiresAt) })}</Small> : null}
            <Button small kind="ghost" title={t('openFamily')} onPress={() => router.push({ pathname: '/admin/family/[id]', params: { id: f.familyId } })} />
          </Card>
        ))}
        {p.families.length > shownFamilies ? (
          <Button small kind="secondary" title={t('showMoreFamilies', { count: Math.min(FAMILY_PAGE, p.families.length - shownFamilies) })} onPress={() => setShownFamilies((n) => n + FAMILY_PAGE)} />
        ) : null}
      </Section>

      {msg ? <Small style={{ color: colors.coralDeep }}>{msg}</Small> : null}
      <Section title={t('dangerZone')}>
        <DangerConfirm label={t('deletePractice')} expected={p.name} body={t('deletePracticeBody')} onConfirm={async (typed) => { await api.run({ action: 'practice.delete', id: p.id, confirm: typed }); if (router.canGoBack()) router.back(); else router.replace('/admin'); }} />
      </Section>
    </Screen>
  );
}
