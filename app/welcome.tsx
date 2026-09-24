import { Ionicons } from '@expo/vector-icons';
import { LinearGradient } from 'expo-linear-gradient';
import { useState } from 'react';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Button, Card, Field, Small } from '@/components/ui';
import { useFamily } from '@/store/FamilyStore';
import { colors, radius, space } from '@/theme';

export default function Welcome() {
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
          <Text style={styles.title}>FamilyBridge</Text>
          <Text style={styles.tag}>Recovery is a family journey.{'\n'}Get on the same page — and stay there.</Text>

          <Card style={styles.card}>
            <View style={styles.tabs}>
              {(['signup', 'signin'] as const).map((t) => (
                <Text key={t} onPress={() => { setTab(t); setMsg(null); }} style={[styles.tab, tab === t && styles.tabOn]}>
                  {t === 'signup' ? 'Create account' : 'Sign in'}
                </Text>
              ))}
            </View>
            <Field label="Email" value={email} onChangeText={setEmail} autoCapitalize="none" keyboardType="email-address" autoComplete="email" textContentType="emailAddress" />
            <Field label="Password" value={password} onChangeText={setPassword} secureTextEntry autoComplete={tab === 'signup' ? 'new-password' : 'current-password'} textContentType={tab === 'signup' ? 'newPassword' : 'password'} placeholder={tab === 'signup' ? 'At least 8 characters' : undefined} onSubmitEditing={submit} />
            {msg ? <Small style={{ color: colors.coral }}>{msg}</Small> : null}
            <Button title={busy ? 'One moment…' : tab === 'signup' ? 'Create account' : 'Sign in'} onPress={submit} disabled={busy || !email.includes('@') || password.length < (tab === 'signup' ? 8 : 1)} />
          </Card>

          <Button title="Explore with a demo family" kind="secondary" icon="eye" onPress={startDemo} style={{ marginTop: space(4), alignSelf: 'center' }} />
          <Text style={styles.foot}>If someone is in danger, call 911. Call or text 988 for crisis support.</Text>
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
  foot: { color: 'rgba(255,255,255,0.75)', fontSize: 12, textAlign: 'center', marginTop: space(6) },
});
