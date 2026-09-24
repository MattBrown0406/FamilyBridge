import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { useTranslation } from 'react-i18next';
import { Button, Card, Field, Row, Small } from '@/components/ui';
import { supabase } from '@/lib/supabase';
import { useFamily } from '@/store/FamilyStore';
import { colors, radius, space } from '@/theme';

export default function Welcome() {
  const { t } = useTranslation('auth');
  const { signIn, signUp, startDemo } = useFamily();
  const [tab, setTab] = useState<'signup' | 'signin'>('signup');
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);

  const submit = async () => {
    setBusy(true);
    setMsg(null);
    const err = tab === 'signup' ? await signUp(email, password) : await signIn(email, password);
    setBusy(false);
    if (err) setMsg(err);
  };

  return (
    <LinearGradient colors={[colors.bridgeDeep, colors.bridge, '#2E8B8B']} style={{ flex: 1 }}>
      <SafeAreaView style={{ flex: 1 }}>
        <ScrollView contentContainerStyle={styles.wrap} keyboardShouldPersistTaps="handled">
          <View style={styles.logo}>
            <Ionicons name="trail-sign" size={34} color={colors.bridgeDeep} />
          </View>
          <Text style={styles.title}>{t('common:appName')}</Text>
          <Text style={styles.tag}>{t('welcome.tagline')}</Text>

          {supabase ? (
          <Card style={styles.card}>
            <View style={styles.tabs}>
              {(['signup', 'signin'] as const).map((k) => (
                <Text key={k} onPress={() => { setTab(k); setMsg(null); }} style={[styles.tab, tab === k && styles.tabOn]}>
                  {k === 'signup' ? t('welcome.createAccount') : t('welcome.signIn')}
                </Text>
              ))}
            </View>
            <Field label={t('welcome.email')} value={email} onChangeText={setEmail} autoCapitalize="none" keyboardType="email-address" autoComplete="email" textContentType="emailAddress" />
            <Field label={t('welcome.password')} value={password} onChangeText={setPassword} secureTextEntry autoComplete={tab === 'signup' ? 'new-password' : 'current-password'} textContentType={tab === 'signup' ? 'newPassword' : 'password'} placeholder={tab === 'signup' ? t('welcome.passwordHint') : undefined} onSubmitEditing={submit} />
            {msg ? <Small style={{ color: colors.coral }}>{msg}</Small> : null}
            <Button title={busy ? t('common:actions.oneMoment') : tab === 'signup' ? t('welcome.createAccount') : t('welcome.signIn')} onPress={submit} disabled={busy || !email.includes('@') || password.length < (tab === 'signup' ? 8 : 1)} />
          </Card>
          ) : null}

          <Text style={styles.demoLabel}>{t('pro:welcome.demoLabel')}</Text>
          <Row style={{ flexWrap: 'wrap', justifyContent: 'center', gap: 10 }}>
            <Button title={t('pro:welcome.demoFamily')} kind="secondary" icon="home" onPress={() => startDemo('family')} />
            <Button title={t('pro:welcome.demoPro')} kind="secondary" icon="briefcase" onPress={() => startDemo('pro')} />
            {process.env.EXPO_PUBLIC_DEMO_ONLY === '1' ? <Button title={t('pro:welcome.demoAdmin')} kind="secondary" icon="shield-half" onPress={() => startDemo('admin')} /> : null}
          </Row>
          <Text style={styles.foot}>{t('welcome.crisisFoot')}</Text>
        </ScrollView>
      </SafeAreaView>
    </LinearGradient>
  );
}

const styles = StyleSheet.create({
  wrap: { padding: space(5), paddingTop: space(12), alignItems: 'center', gap: space(2), width: '100%', maxWidth: 480, alignSelf: 'center' },
  logo: { width: 72, height: 72, borderRadius: 22, backgroundColor: colors.sunrise, alignItems: 'center', justifyContent: 'center', marginBottom: space(2) },
  title: { color: '#fff', fontSize: 34, fontWeight: '900', letterSpacing: -1 },
  tag: { color: 'rgba(255,255,255,0.88)', fontSize: 16, textAlign: 'center', lineHeight: 23, marginBottom: space(4) },
  card: { width: '100%', gap: space(3), borderRadius: radius.lg, padding: space(5) },
  tabs: { flexDirection: 'row', backgroundColor: colors.bg, borderRadius: 999, padding: 4 },
  tab: { flex: 1, textAlign: 'center', paddingVertical: 9, borderRadius: 999, fontWeight: '700', color: colors.muted, overflow: 'hidden' },
  tabOn: { backgroundColor: colors.card, color: colors.bridgeDeep },
  demoLabel: { color: 'rgba(255,255,255,0.85)', fontWeight: '700', fontSize: 13, marginTop: space(5), marginBottom: space(1) },
  foot: { color: 'rgba(255,255,255,0.75)', fontSize: 12, textAlign: 'center', marginTop: space(6) },
});
