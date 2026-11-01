import { Stack, router } from 'expo-router';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, View } from 'react-native';
import { adminCheckResult, AdminVerified } from '@/components/admin/useAdmin';
import { Button, Empty, Screen } from '@/components/ui';
import { supabase } from '@/lib/supabase';
import { useFamily } from '@/store/FamilyStore';
import { colors, space } from '@/theme';

export default function AdminLayout() {
  const { t } = useTranslation('admin');
  const { mode, session, isAdmin } = useFamily();
  const uid = session?.user.id ?? null;
  // The store's isAdmin starts false and only turns true once its check returns, so check here too:
  // a signed-in account that isn't an admin gets a clear message instead of an endless spinner.
  // A failed check (offline) is neither answer: it offers Try again.
  const [checked, setChecked] = useState<{ uid: string; admin: boolean; failed?: boolean } | null>(null);
  const [attempt, setAttempt] = useState(0);
  useEffect(() => {
    if (!uid || !supabase || isAdmin || mode === 'adminDemo') return;
    let live = true;
    supabase.rpc('is_app_admin').then(
      (r) => {
        if (!live) return;
        const result = adminCheckResult(r);
        setChecked({ uid, admin: result === 'admin', failed: result === 'failed' });
      },
      () => { if (live) setChecked({ uid, admin: false, failed: true }); },
    );
    return () => { live = false; };
  }, [uid, isAdmin, mode, attempt]);

  const verified = !!uid && checked?.uid === uid && checked.admin ? uid : null;
  const allowed = mode === 'adminDemo' || isAdmin || !!verified;
  const failed = !allowed && !!uid && checked?.uid === uid && !!checked.failed;
  const denied = !allowed && !failed && mode !== 'loading' && (!uid || !supabase || (checked?.uid === uid && !checked.admin));

  if (failed) {
    return (
      <Screen>
        <View style={{ marginTop: space(8), gap: space(4) }}>
          <Empty icon="cloud-offline-outline" title={t('checkFailed')} body={t('auth:errors.network')} />
          <Button icon="refresh" title={t('common:actions.tryAgain')} onPress={() => { setChecked(null); setAttempt((n) => n + 1); }} />
          <Button kind="secondary" icon="arrow-back" title={t('adminsOnly.back')} onPress={() => router.replace('/')} />
        </View>
      </Screen>
    );
  }

  if (denied) {
    return (
      <Screen>
        <View style={{ marginTop: space(8), gap: space(4) }}>
          <Empty icon="lock-closed" title={t('adminsOnly.title')} body={t('adminsOnly.body')} />
          <Button kind="secondary" icon="arrow-back" title={t('adminsOnly.back')} onPress={() => router.replace('/')} />
        </View>
      </Screen>
    );
  }
  if (!allowed) return <ActivityIndicator color={colors.ink} style={{ flex: 1, backgroundColor: colors.bg }} />;
  // Screens use this check too, so they load even when the store's own admin check failed.
  return (
    <AdminVerified.Provider value={verified}>
      <Stack
        screenOptions={{
          headerStyle: { backgroundColor: colors.ink },
          headerShadowVisible: false,
          headerTintColor: '#fff',
          headerTitleStyle: { fontWeight: '800', color: '#fff' },
          headerBackTitle: '',
          contentStyle: { backgroundColor: colors.bg },
        }}
      />
    </AdminVerified.Provider>
  );
}
