import { LinearGradient } from 'expo-linear-gradient';
import { router } from 'expo-router';
import { useTranslation } from 'react-i18next';
import { Image, StyleSheet, Text, View } from 'react-native';
import { useTogether } from '@/components/together/useTogether';
import { Avatar, Body, Button, Card, Label, Progress, Row, Section, Small } from '@/components/ui';
import { relTime } from '@/lib/dates';
import { daysInRecovery } from '@/lib/recoveryDays';
import { milestone, pct, recoveryMember, unityScore } from '@/lib/scores';
import { useFamily } from '@/store/FamilyStore';
import { colors, radius, space } from '@/theme';

/**
 * The family at a glance (moved from Today to What's going on in 7.0, so Today leads with one next step): the days
 * counter, the latest win and how the whole family is following through (the Family Unity Score).
 */
export function FamilyGlance() {
  const { t } = useTranslation('today');
  const { state, member } = useFamily();
  const { lovedName, current } = useTogether();
  const now = new Date();
  const r = recoveryMember(state);
  // The days counter shows only when a start day is saved, whatever the stage: a family that signed up while still
  // using has none until a helper moves the stage on; families from before stage-first onboarding keep theirs. A family
  // a parent started may have no one in recovery on the app yet: the count is still theirs.
  const days = daysInRecovery(state, now);
  const sober = days ?? 0;
  const { next, prev } = milestone(sober);
  const baseUnity = unityScore(state, now);
  // "On the same page" comes from the Alignment Check once the family has taken it.
  const unity = (() => {
    if (current?.score == null) return baseUnity;
    const parts = baseUnity.parts.map((p) => (p.key === 'align' ? { ...p, value: current.score! / 100 } : p));
    const known = parts.filter((p) => p.value !== null) as { value: number }[];
    return { score: Math.round((known.reduce((x, p) => x + p.value, 0) / known.length) * 100), parts };
  })();
  const latestWin = [...state.wins].sort((a, b) => b.at.localeCompare(a.at))[0];
  return (
    <>
      {days !== null ? (
        <LinearGradient colors={[colors.bridgeDeep, colors.bridge]} start={{ x: 0, y: 0 }} end={{ x: 1, y: 1 }} style={styles.hero}>
          <Row style={{ justifyContent: 'space-between' }}>
            <View style={{ flex: 1 }}>
              <Text style={styles.heroLabel}>{t('hero.label', { name: (r?.name ?? lovedName).toUpperCase() })}</Text>
              <Row style={{ alignItems: 'flex-end', gap: 8 }}>
                <Text style={styles.heroNum}>{sober}</Text>
                <Text style={styles.heroUnit}>{t('hero.days', { count: sober })}</Text>
              </Row>
            </View>
            <Image source={require('../../../assets/logo.png')} style={styles.bridgeIcon} accessibilityLabel="FamilyBridge" />
          </Row>
          <View style={{ gap: 6, marginTop: space(2) }}>
            <Progress value={(sober - prev) / (next - prev)} color={colors.sunrise} height={5} />
            <Text style={styles.heroSub}>{t('hero.toMilestone', { count: next - sober, next })}</Text>
          </View>
        </LinearGradient>
      ) : null}

      {latestWin ? (
        <Section title={t('latestWin.title')} action={<Button small kind="ghost" title={t('common:actions.seeAll')} onPress={() => router.push('/tools/wins')} />}>
          <Card tint={colors.sunriseSoft}>
            <Row style={{ alignItems: 'flex-start' }}>
              <Avatar member={member(latestWin.memberId)} />
              <View style={{ flex: 1, gap: 2 }}>
                <Body>{latestWin.text}</Body>
                <Small>
                  {member(latestWin.memberId)?.name} · {relTime(latestWin.at)} · {t('latestWin.cheers', { count: latestWin.cheers.length })}
                </Small>
              </View>
            </Row>
          </Card>
        </Section>
      ) : null}

      {/* How the whole family is following through, as Today showed it before 7.0. */}
      <Card>
        <Row style={{ justifyContent: 'space-between', alignItems: 'flex-start' }}>
          <View style={{ flex: 1, gap: 2 }}>
            <Label>{t('unity.title')}</Label>
            <Small>{t('unity.sub')}</Small>
          </View>
          {/* Nothing known yet (a new family): a neutral dash, not a red 0. */}
          <Text style={[styles.score, { color: unity.score === null ? colors.muted : unity.score >= 75 ? colors.sageDeep : unity.score >= 50 ? colors.sunriseDeep : colors.coralDeep }]}>{unity.score ?? '—'}</Text>
        </Row>
        <View style={{ gap: space(2.5), marginTop: space(3) }}>
          {unity.parts.map((p) => (
            <View key={p.key} style={{ gap: 4 }}>
              <Row style={{ justifyContent: 'space-between' }}>
                <Small style={{ color: colors.ink }}>{t(`unity.${p.key}`)}</Small>
                <Small style={{ fontWeight: '700', color: colors.ink }}>{pct(p.value)}</Small>
              </Row>
              <Progress value={p.value ?? 0} />
            </View>
          ))}
        </View>
      </Card>
    </>
  );
}

const styles = StyleSheet.create({
  hero: { borderRadius: radius.lg, paddingHorizontal: space(4), paddingVertical: space(3.5) },
  heroLabel: { color: 'rgba(255,255,255,0.75)', fontSize: 12, fontWeight: '800', letterSpacing: 1 },
  heroNum: { color: '#fff', fontSize: 36, fontWeight: '900', letterSpacing: -1.5, lineHeight: 42 },
  heroUnit: { color: 'rgba(255,255,255,0.85)', fontSize: 16, fontWeight: '700', marginBottom: 6 },
  heroSub: { color: 'rgba(255,255,255,0.85)', fontSize: 13, fontWeight: '600' },
  bridgeIcon: { width: 40, height: 40 },
  score: { fontSize: 40, fontWeight: '900', letterSpacing: -1 },
});
