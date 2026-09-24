import { Ionicons } from '@expo/vector-icons';
import { Stack } from 'expo-router';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, Linking, Platform, View } from 'react-native';
import type { PurchasesPackage } from 'react-native-purchases';
import { Body, Button, Card, H1, H2, Intro, Row, Screen, Small } from '@/components/ui';
import { buy, getPackages, purchasesAvailable, restore } from '@/lib/purchases';
import { useFamily } from '@/store/FamilyStore';
import { colors, space } from '@/theme';

const BENEFITS = ['coach', 'family', 'support'] as const;

export default function Subscription() {
  const { t } = useTranslation('subscription');
  const { state, mode, refresh } = useFamily();
  const [pkgs, setPkgs] = useState<PurchasesPackage[] | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const storeReady = purchasesAvailable && Platform.OS !== 'web' && mode === 'synced';

  useEffect(() => {
    if (storeReady) getPackages().then(setPkgs);
    else setPkgs([]);
  }, [storeReady]);

  const purchase = async (p: PurchasesPackage) => {
    setBusy(p.identifier);
    setMsg(null);
    try {
      const ok = await buy(p);
      setMsg(ok ? t('thanks') : t('pending'));
      // The RevenueCat webhook updates the family on the server; give it a moment, then reload.
      setTimeout(() => refresh().catch(() => {}), 4000);
    } catch (e) {
      const cancelled = (e as { userCancelled?: boolean })?.userCancelled;
      if (!cancelled) setMsg(t('failed'));
    } finally {
      setBusy(null);
    }
  };

  const restoreAll = async () => {
    setBusy('restore');
    try {
      setMsg((await restore()) ? t('restored') : t('nothingToRestore'));
      setTimeout(() => refresh().catch(() => {}), 4000);
    } catch {
      setMsg(t('failed'));
    } finally {
      setBusy(null);
    }
  };

  return (
    <Screen>
      <Stack.Screen options={{ title: t('title') }} />
      <View style={{ alignItems: 'center', gap: space(2), paddingVertical: space(3) }}>
        <View style={{ width: 64, height: 64, borderRadius: 20, backgroundColor: colors.sunrise, alignItems: 'center', justifyContent: 'center' }}>
          <Ionicons name="star" size={30} color="#fff" />
        </View>
        <H1>{t('headline')}</H1>
        <Small style={{ textAlign: 'center', maxWidth: 420 }}>{t('subhead')}</Small>
      </View>

      {state.premium ? (
        <Intro icon="checkmark-circle" color={colors.sage}>
          {t('active')}
        </Intro>
      ) : null}

      <Card style={{ gap: space(3) }}>
        {BENEFITS.map((b) => (
          <Row key={b} style={{ alignItems: 'flex-start' }}>
            <Ionicons name="checkmark-circle" size={20} color={colors.sage} />
            <View style={{ flex: 1 }}>
              <H2 style={{ fontSize: 15 }}>{t(`benefits.${b}.title`)}</H2>
              <Small>{t(`benefits.${b}.body`)}</Small>
            </View>
          </Row>
        ))}
      </Card>

      {!state.premium ? (
        mode === 'demo' ? (
          <Intro icon="information-circle">{t('demo')}</Intro>
        ) : !storeReady ? (
          <Intro icon="information-circle">{Platform.OS === 'web' ? t('webOnly') : t('comingSoon')}</Intro>
        ) : pkgs === null ? (
          <ActivityIndicator color={colors.bridge} />
        ) : pkgs.length === 0 ? (
          <Intro icon="information-circle">{t('comingSoon')}</Intro>
        ) : (
          pkgs.map((p) => (
            <Card key={p.identifier} style={{ gap: space(2) }}>
              <Row style={{ justifyContent: 'space-between' }}>
                <H2>{p.product.title}</H2>
                <H2 style={{ color: colors.bridge }}>{p.product.priceString}</H2>
              </Row>
              {p.product.description ? <Small>{p.product.description}</Small> : null}
              <Button title={busy === p.identifier ? t('common:actions.oneMoment') : t('subscribe')} disabled={!!busy} onPress={() => purchase(p)} />
            </Card>
          ))
        )
      ) : null}

      {msg ? <Body style={{ textAlign: 'center' }}>{msg}</Body> : null}

      {storeReady ? <Button kind="ghost" title={busy === 'restore' ? t('common:actions.oneMoment') : t('restore')} onPress={restoreAll} disabled={!!busy} /> : null}
      <Small style={{ textAlign: 'center' }}>{t('legal')}</Small>
      <Row style={{ justifyContent: 'center', gap: space(4) }}>
        <Button small kind="ghost" title={t('terms')} onPress={() => Linking.openURL('https://www.apple.com/legal/internet-services/itunes/dev/stdeula/')} />
        {Platform.OS === 'ios' ? <Button small kind="ghost" title={t('manage')} onPress={() => Linking.openURL('https://apps.apple.com/account/subscriptions')} /> : null}
      </Row>
    </Screen>
  );
}
