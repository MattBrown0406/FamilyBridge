import { Ionicons } from '@expo/vector-icons';
import { Stack, router, useFocusEffect } from 'expo-router';
import { useCallback } from 'react';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { Platform, Pressable, Text, useWindowDimensions, View } from 'react-native';
import { callNumber } from '@/components/callNumber';
import { CrisisReach } from '@/components/care/CrisisReach';
import { useEasyView } from '@/components/EasyView';
import { DEMO_FAMILY_ID } from '@/data/seed';
import { CoachingAfterSosOffer } from '@/components/ServiceOffers';
import { NaloxoneWhere } from '@/components/safety/SafetyBits';
import { Body, Button, Card, H2, Label, Screen, Section, Small } from '@/components/ui';
import { setCrisisShown } from '@/lib/crisisOpen';
import { useFamily } from '@/store/FamilyStore';
import { colors, radius, space } from '@/theme';

const LINES: { id: string; url: string; icon: React.ComponentProps<typeof Ionicons>['name']; color: string }[] = [
  // Deep fills: white text (and the subtitle) on them is AA readable.
  { id: 'call911', url: 'tel:911', icon: 'call', color: colors.coralDeep },
  { id: 'call988', url: 'tel:988', icon: 'chatbubble-ellipses', color: colors.plum },
  { id: 'poison', url: 'tel:18002221222', icon: 'alert-circle', color: colors.sunriseDeep },
  { id: 'samhsa', url: 'tel:18006624357', icon: 'medkit', color: colors.bridge },
  { id: 'dv', url: 'tel:18007997233', icon: 'shield', color: colors.sunriseDeep },
];

const NARCAN_STEPS = ['check', 'call', 'naloxone', 'breathing', 'secondDose', 'stay'] as const;

/**
 * inTab: shown as the Help tab, where there is nothing to go back to and Home is a tab away. quick: the Help tab's
 * one-tap links (Right now, Overdose Ready), right under the call buttons.
 */
export default function Crisis({ inTab = false, quick }: { inTab?: boolean; quick?: ReactNode } = {}) {
  const { t } = useTranslation('crisis');
  const { mode, state, session } = useFamily();
  // While this is in front, a late AI crisis verdict from the Coach doesn't open a second crisis screen on top.
  useFocusEffect(
    useCallback(() => {
      setCrisisShown(true);
      return () => setCrisisShown(false);
    }, []),
  );
  // Easy view: the call buttons' words grow too.
  const { scale: z } = useEasyView();
  // Easy view's bigger text on a narrow phone (iPhone SE): the arrow gives its room to the words, so a long one
  // ("Envenenamientos") isn't cut in the middle. The whole card is the button either way.
  const { width } = useWindowDimensions();
  const tight = z > 1 && width < 360;
  // Offline (an account that couldn't be loaded) this screen is reachable from the offline screen, and the state may
  // still be the demo family's from the cold start: show the family's kits only when a read loaded this family, and
  // offer nothing that needs the connection or another screen (the Gate keeps the rest of the app on /offline).
  const offline = mode === 'offline';
  // Also reachable before an account is set up or approved (signed out, setting up, waiting for approval, a practice
  // account awaiting its team): the lines and overdose steps only, nothing that needs a family.
  const noFamily = mode === 'signedOut' || mode === 'noFamily' || mode === 'pending' || mode === 'proPending' || mode === 'pro' || mode === 'proDemo';
  const familyLoaded = !!state.familyId && state.familyId !== DEMO_FAMILY_ID;
  return (
    <Screen>
      {/* Opened first (a link, or before signing in) there's nothing to go back to: a way home instead. */}
      {/* As the Help tab, only the header's title: a title would rename the tab. */}
      <Stack.Screen options={{ ...(inTab ? { headerTitle: t('title') } : { title: t('title') }), ...(!inTab && Platform.OS !== 'web' && !router.canGoBack() ? { headerLeft: () => <Button small kind="ghost" title={t('home')} onPress={() => router.replace('/')} /> } : {}) }} />
      {LINES.map((l) => (
        <Pressable key={l.id} accessibilityRole="button" onPress={() => callNumber(l.url)}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: space(3), backgroundColor: l.color, borderRadius: radius.md, padding: space(4) }}>
            <Ionicons name={l.icon} size={26} color="#fff" />
            <View style={{ flex: 1 }}>
              <Text style={{ color: '#fff', fontWeight: '800', fontSize: 18 * z }}>{t(`lines.${l.id}.title`)}</Text>
              <Text style={{ color: 'rgba(255,255,255,0.9)', fontSize: 13 * z }}>{t(`lines.${l.id}.sub`)}</Text>
            </View>
            {tight ? null : <Ionicons name="chevron-forward" size={20} color="#fff" />}
          </View>
        </Pressable>
      ))}

      {/* Other screens: not offline (the Gate keeps the rest of the app on /offline) nor before there's a family. */}
      {offline || noFamily ? null : quick}
      {noFamily ? null : <CrisisReach key={Platform.OS === 'android' ? JSON.stringify([mode, session?.user.id, state.familyId]) : undefined} />}
      {offline || noFamily ? null : <CoachingAfterSosOffer />}

      <Section title={t('overdose.title')}>
        <Card style={{ gap: 10 }}>
          <Small>{t('overdose.signs')}</Small>
          {NARCAN_STEPS.map((step, i) => (
            <View key={step} style={{ flexDirection: 'row', gap: 10 }}>
              <H2 style={{ color: colors.coralDeep, fontSize: 15, width: 18 }}>{i + 1}</H2>
              <Body style={{ flex: 1 }}>{t(`overdose.steps.${step}`)}</Body>
            </View>
          ))}
          <Small>{t('overdose.goodSamaritan')}</Small>
        </Card>
      </Section>

      {noFamily ? null : !offline ? <NaloxoneWhere /> : familyLoaded ? <NaloxoneWhere showManage={false} /> : null}

      <Section title={t('withdrawal.title')}>
        <Card>
          <Body>{t('withdrawal.body')}</Body>
        </Card>
      </Section>

      <Section title={t('self.title')}>
        <Card tint={colors.bridgeSoft}>
          <Label>{t('self.label')}</Label>
          <Body style={{ marginTop: 4 }}>{t('self.body')}</Body>
        </Card>
      </Section>
    </Screen>
  );
}
