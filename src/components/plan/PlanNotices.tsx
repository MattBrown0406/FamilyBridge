import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { Body, Button, Card, Row, Small } from '@/components/ui';
import { orgPaid, planEnded, planGraceEnds } from '@/lib/chatRelease';
import { fmtDayYear, dayKey } from '@/lib/dates';
import { orgName } from '@/lib/orgName';
import { isLinkLive } from '@/store/careMap';
import { colors, space } from '@/theme';
import { PLAN_LIMITS, type FamilyState, type ProState } from '@/types';

const day = (ms: number) => fmtDayYear(dayKey(new Date(ms)));

/**
 * Practice home: a plan that ended (3 days to renew, then its families are asked to find someone else or subscribe),
 * and a practice at its plan's family limit (upgrade, or new referrals stay paused until a spot opens). The owner
 * gets the buttons; the rest of the team reads the same line.
 */
export function PracticePlanNotices({ pro }: { pro: ProState }) {
  const { t } = useTranslation('plan');
  const [keepPaused, setKeepPaused] = useState(false);
  const owner = pro.staff.find((s) => s.id === pro.meId)?.role === 'owner';
  const graceEnds = planGraceEnds(pro.org);
  const families = pro.cases.filter((c) => (c.link.kind ?? 'ongoing') === 'ongoing' && isLinkLive(c.link)).length;
  const limit = orgPaid(pro.org) ? PLAN_LIMITS[pro.org.plan ?? 'none'] : PLAN_LIMITS.none;
  const full = limit !== null && families >= limit;
  return (
    <>
      {graceEnds ? (
        <Card tint={colors.coralSoft} style={{ gap: space(2) }}>
          <Row style={{ alignItems: 'flex-start' }}>
            <Ionicons name="alert-circle" size={18} color={colors.coral} style={{ marginTop: 1 }} />
            <View style={{ flex: 1, gap: 2 }}>
              <Body style={{ fontWeight: '800' }}>{t('lapsed.title')}</Body>
              <Small style={{ color: colors.ink }}>{t('lapsed.body', { ended: day(new Date(pro.org.planUntil!).getTime()), by: day(graceEnds) })}</Small>
            </View>
          </Row>
          {owner ? <Button small icon="card" title={t('lapsed.renew')} onPress={() => router.push('/pro/billing')} /> : <Small>{t('ownerDecides')}</Small>}
        </Card>
      ) : null}
      {full && !keepPaused ? (
        <Card tint={colors.sunriseSoft} style={{ gap: space(2) }}>
          <Row style={{ alignItems: 'flex-start' }}>
            <Ionicons name="people" size={18} color={colors.sunrise} style={{ marginTop: 1 }} />
            <View style={{ flex: 1, gap: 2 }}>
              <Body style={{ fontWeight: '800' }}>{t('full.title', { count: limit ?? 0 })}</Body>
              <Small style={{ color: colors.ink }}>{t('full.body')}</Small>
            </View>
          </Row>
          {owner ? (
            <Row style={{ flexWrap: 'wrap', gap: 8 }}>
              <Button small icon="arrow-up-circle" title={t('full.upgrade')} onPress={() => router.push('/pro/billing')} />
              <Button small kind="ghost" title={t('full.keepPaused')} onPress={() => setKeepPaused(true)} />
            </Row>
          ) : (
            <Small>{t('ownerDecides')}</Small>
          )}
        </Card>
      ) : null}
    </>
  );
}

/**
 * Family Today: a practice the family is connected to let its plan end more than 3 days ago. The family is asked to
 * find a new professional, or subscribe to Family Plus itself.
 */
export function FamilyPlanEnded({ state }: { state: FamilyState }) {
  const { t } = useTranslation('plan');
  const care = state.care;
  if (!care) return null;
  const ended = care.links
    .filter((l) => (l.kind ?? 'ongoing') === 'ongoing' && isLinkLive(l))
    .map((l) => care.orgs.find((o) => o.id === l.orgId))
    .filter((o): o is NonNullable<typeof o> => !!o && planEnded(o));
  if (!ended.length) return null;
  // A family with its own Family Plus keeps it: it's only asked about a new professional.
  const ownPlus = !!state.plan?.ownUntil && Date.parse(state.plan.ownUntil) > Date.now();
  return (
    <Card tint={colors.sunriseSoft} style={{ gap: space(2) }}>
      <Body style={{ fontWeight: '800' }}>{t('ended.title', { practice: ended.map((o) => orgName(o)).join(', ') })}</Body>
      <Small style={{ color: colors.ink }}>{t(ownPlus ? 'ended.bodyOwnPlus' : 'ended.body')}</Small>
      <Row style={{ flexWrap: 'wrap', gap: 8 }}>
        <Button small icon="compass" title={t('ended.find')} onPress={() => router.push('/tools/find-professional')} />
        {ownPlus ? null : <Button small kind="secondary" icon="star" title={t('ended.subscribe')} onPress={() => router.push('/tools/subscription')} />}
      </Row>
    </Card>
  );
}
