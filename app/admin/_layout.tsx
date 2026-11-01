import { Stack, router } from 'expo-router';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, View } from 'react-native';
import { AdminVerified } from '@/components/admin/useAdmin';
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
  const [checked, setChecked] = useState<{ uid: string; admin: boolean } | null>(null);
  useEffect(() => {
    if (!uid || !supabase || isAdmin || mode === 'adminDemo') return;
    let live = true;
    supabase.rpc('is_app_admin').then(
      ({ data }) => { if (live) setChecked({ uid, admin: data === true }); },
      () => { if (live) setChecked({ uid, admin: false }); },
    );
    return () => { live = false; };
  }, [uid, isAdmin, mode]);

  const verified = !!uid && checked?.uid === uid && checked.admin ? uid : null;
  const allowed = mode === 'adminDemo' || isAdmin || !!verified;
  const denied = !allowed && mode !== 'loading' && (!uid || !supabase || (checked?.uid === uid && !checked.admin));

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
