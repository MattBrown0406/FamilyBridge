import { Ionicons } from '@expo/vector-icons';
import { useState } from 'react';
import { Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Body, Button, Card, Chips, Field, H1, Label, Small } from '@/components/ui';
import { addDays, dayKey } from '@/lib/dates';
import { useFamily } from '@/store/FamilyStore';
import { colors, radius, space } from '@/theme';
import type { Role } from '@/types';

const ROLES: readonly Role[] = ['parent', 'spouse', 'sibling', 'child', 'grandparent', 'recovery', 'professional'];
const ROLE_LABEL: Record<Role, string> = { recovery: "I'm in recovery", parent: 'Parent', spouse: 'Spouse / partner', sibling: 'Sibling', child: 'Adult child', grandparent: 'Grandparent', professional: 'Professional' };

export default function Onboarding() {
  const { createFamily, joinFamily, signOut, syncError } = useFamily();
  const [path, setPath] = useState<'create' | 'join' | null>(null);
  const [familyName, setFamilyName] = useState('');
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [role, setRole] = useState<Role>('parent');
  const [relation, setRelation] = useState('');
  const [days, setDays] = useState('');
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const go = async () => {
    setBusy(true);
    setErr(null);
    const you = { name, role, relation: relation.trim() || ROLE_LABEL[role] };
    const n = Number(days);
    const start = days.trim() && n >= 0 ? dayKey(addDays(new Date(), -n)) : undefined;
    const e = path === 'create' ? await createFamily(familyName, you, start) : await joinFamily(code, you);
    setBusy(false);
    if (e) setErr(e);
  };

  const valid = name.trim() && (path === 'create' ? familyName.trim() : code.trim().length >= 6);

  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: colors.bg }}>
      <ScrollView contentContainerStyle={styles.wrap} keyboardShouldPersistTaps="handled">
        <H1>Welcome to FamilyBridge</H1>
        <Body style={{ color: colors.muted }}>Let's get your family connected. One person creates the family, then shares an invite code with everyone else.</Body>
        {syncError ? <Small style={{ color: colors.coral }}>{syncError}</Small> : null}

        <View style={{ gap: space(3), marginTop: space(2) }}>
          {([
            ['create', 'home', 'Start our family', "I'm the first one here"],
            ['join', 'key', 'Join my family', 'Someone gave me an invite code'],
          ] as const).map(([k, icon, t, sub]) => (
            <Pressable key={k} onPress={() => setPath(k)}>
              <Card style={[styles.choice, path === k && { borderColor: colors.bridge, borderWidth: 2 }]}>
                <View style={styles.choiceIcon}>
                  <Ionicons name={icon} size={22} color={colors.bridge} />
                </View>
                <View style={{ flex: 1 }}>
                  <Text style={styles.choiceTitle}>{t}</Text>
                  <Small>{sub}</Small>
                </View>
                <Ionicons name={path === k ? 'radio-button-on' : 'radio-button-off'} size={22} color={path === k ? colors.bridge : colors.muted} />
              </Card>
            </Pressable>
          ))}
        </View>

        {path ? (
          <Card style={{ gap: space(3.5) }}>
            {path === 'create' ? (
              <Field label="Family name" value={familyName} onChangeText={setFamilyName} placeholder="e.g. The Carter Family" />
            ) : (
              <Field label="Invite code" value={code} onChangeText={(t) => setCode(t.toUpperCase())} autoCapitalize="characters" placeholder="8 characters" />
            )}
            <Field label="Your first name" value={name} onChangeText={setName} />
            <Label>Your role</Label>
            <Chips options={ROLES} value={role} onChange={setRole} labels={ROLE_LABEL} />
            <Field label="Relationship (optional)" value={relation} onChangeText={setRelation} placeholder="e.g. Mom, Stepdad, Wife" />
            {path === 'create' ? (
              <Field label="Days in recovery so far (optional)" value={days} onChangeText={setDays} keyboardType="number-pad" placeholder="e.g. 30 — leave blank to start today" />
            ) : null}
            {err ? <Small style={{ color: colors.coral }}>{err}</Small> : null}
            <Button title={busy ? 'One moment…' : path === 'create' ? 'Create our family' : 'Join family'} onPress={go} disabled={busy || !valid} />
          </Card>
        ) : null}

        <Button title="Sign out" kind="ghost" onPress={signOut} style={{ alignSelf: 'center' }} />
      </ScrollView>
    </SafeAreaView>
  );
}

const styles = StyleSheet.create({
  wrap: { padding: space(5), paddingTop: space(10), gap: space(3), width: '100%', maxWidth: 560, alignSelf: 'center' },
  choice: { flexDirection: 'row', alignItems: 'center', gap: space(3), borderRadius: radius.md },
  choiceIcon: { width: 44, height: 44, borderRadius: 13, backgroundColor: colors.bridgeSoft, alignItems: 'center', justifyContent: 'center' },
  choiceTitle: { fontSize: 16, fontWeight: '800', color: colors.ink },
});
