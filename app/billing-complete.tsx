import { Ionicons } from '@expo/vector-icons';
import { Stack, router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, View } from 'react-native';
import { Body, Button, H1, Screen, Small } from '@/components/ui';
import { dayKey, fmtDay } from '@/lib/dates';
import { finalizeCheckout, type FinalizeResult } from '@/lib/practiceBilling';
import { colors, space } from '@/theme';

/** Square sends the practice owner here after paying. Opens signed in or out (Gate lets it through). */
export default function BillingComplete() {
  const { t } = useTranslation('pro');
  const { checkout } = useLocalSearchParams<{ checkout?: string }>();
  const [result, setResult] = useState<FinalizeResult | null>(null);

  useEffect(() => {
    if (!checkout) return setResult({ ok: false, error: t('billing.done.missing') });
    let cancelled = false;
    (async () => {
      // Square can take a few seconds to mark the payment complete.
      for (let attempt = 0; attempt < 6 && !cancelled; attempt++) {
        const r = await finalizeCheckout(checkout).catch((): FinalizeResult => ({ ok: false, error: '' }));
        if (r.ok || !r.pending || attempt === 5) {
          // Server wording is English (and technical); show the translated line instead.
          if (!cancelled) setResult(r.ok || r.pending ? r : { ok: false, error: t('billing.failed') });
          return;
        }
        await new Promise((res) => setTimeout(res, 2500));
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [checkout, t]);

  return (
    <Screen>
      <Stack.Screen options={{ title: t('billing.title') }} />
      <View style={{ alignItems: 'center', gap: space(3), paddingVertical: space(6) }}>
        {!result ? (
          <>
            <ActivityIndicator color={colors.bridge} />
            <Body>{t('billing.done.checking')}</Body>
          </>
        ) : result.ok ? (
          <>
            <Ionicons name="checkmark-circle" size={56} color={colors.sage} />
            <H1>{t('billing.done.title')}</H1>
            <Body style={{ textAlign: 'center' }}>
              {t('billing.done.body', { plan: t(`plan.names.${result.plan}`), date: fmtDay(dayKey(new Date(result.until))) })}
            </Body>
            <Small style={{ textAlign: 'center' }}>{result.renews ? t(`billing.done.renews.${result.period}`) : t('billing.done.noRenewal')}</Small>
          </>
        ) : (
          <>
            <Ionicons name="alert-circle" size={56} color={colors.coral} />
            <Body style={{ textAlign: 'center' }}>{result.pending ? t('billing.done.pending') : result.error}</Body>
          </>
        )}
        <Button title={t('billing.done.open')} onPress={() => router.replace('/')} />
      </View>
    </Screen>
  );
}
