import { Stack, router } from 'expo-router';
import { useState } from 'react';
import { Alert, Platform, Pressable, View } from 'react-native';
import { Avatar, Body, Button, Card, Chips, Field, H2, Intro, Label, Pill, Row, Screen, Section, Sheet, Small } from '@/components/ui';
import { dayKey, fmtDay } from '@/lib/dates';
import { uid } from '@/lib/id';
import { useFamily } from '@/store/FamilyStore';
import { colors, memberPalette, space } from '@/theme';
import type { Role } from '@/types';

const ROLES: readonly Role[] = ['recovery', 'parent', 'spouse', 'sibling', 'child', 'grandparent', 'professional'];
const ROLE_LABEL: Record<Role, string> = { recovery: 'In recovery', parent: 'Parent', spouse: 'Spouse / partner', sibling: 'Sibling', child: 'Adult child', grandparent: 'Grandparent', professional: 'Professional' };

export default function Family() {
  const { state, me, update, reset } = useFamily();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [relation, setRelation] = useState('');
  const [role, setRole] = useState<Role>('sibling');

  const add = () => {
    if (!name.trim()) return;
    const color = memberPalette[state.members.length % memberPalette.length];
    update((s) => ({ ...s, members: [...s.members, { id: uid(), name: name.trim(), role, relation: relation.trim() || ROLE_LABEL[role], color }] }));
    setOpen(false);
    setName('');
    setRelation('');
  };

  const switchTo = (id: string) => {
    update((s) => ({ ...s, currentMemberId: id }));
    router.back();
  };

  const resetDemo = () => {
    const go = () => reset();
    if (Platform.OS === 'web') {
      if (globalThis.confirm?.('Reset all data back to the demo family?')) go();
    } else {
      Alert.alert('Reset demo?', 'All data goes back to the demo family.', [{ text: 'Cancel', style: 'cancel' }, { text: 'Reset', style: 'destructive', onPress: go }]);
    }
  };

  return (
    <Screen>
      <Stack.Screen options={{ title: 'Family Members' }} />
      <Intro icon="people" color={colors.bridge}>
        Tap a person to see FamilyBridge through their eyes. (Preview mode — once accounts are connected, each person signs in on their own phone.)
      </Intro>
      <Section title={state.familyName}>
        {state.members.map((m) => (
          <Pressable key={m.id} onPress={() => switchTo(m.id)}>
            <Card style={{ flexDirection: 'row', alignItems: 'center', gap: space(3), borderColor: m.id === me.id ? m.color : colors.line, borderWidth: m.id === me.id ? 2 : 1 }}>
              <Avatar member={m} size={40} />
              <View style={{ flex: 1 }}>
                <H2 style={{ fontSize: 16 }}>{m.name}</H2>
                <Small>{m.relation}</Small>
              </View>
              {m.id === me.id ? <Pill text="Viewing as" color={m.color} /> : <Pill text={ROLE_LABEL[m.role]} color={colors.muted} />}
            </Card>
          </Pressable>
        ))}
      </Section>
      <Button title="Invite a family member" icon="person-add" onPress={() => setOpen(true)} />

      <Section title="Recovery date">
        <Card style={{ gap: 8 }}>
          <Body>Sobriety counted from {fmtDay(state.recoveryStartDay)}</Body>
          <Field value={state.recoveryStartDay} onChangeText={(t) => /^\d{4}-\d{2}-\d{2}$/.test(t) && update((s) => ({ ...s, recoveryStartDay: t }))} placeholder="YYYY-MM-DD" />
          <Small>A reset date is not a failure — every day counts. Use format YYYY-MM-DD.</Small>
          <Button small kind="secondary" title="Start from today" onPress={() => update((s) => ({ ...s, recoveryStartDay: dayKey() }))} />
        </Card>
      </Section>

      <Button title="Reset demo data" kind="ghost" icon="refresh" onPress={resetDemo} />

      <Sheet visible={open} onClose={() => setOpen(false)} title="Add family member">
        <Field label="Name" value={name} onChangeText={setName} />
        <Label>Role</Label>
        <Chips options={ROLES} value={role} onChange={setRole} labels={ROLE_LABEL} />
        <Field label="Relationship (optional)" value={relation} onChangeText={setRelation} placeholder="e.g. Aunt, Stepdad, Therapist" />
        <Button title="Add" onPress={add} disabled={!name.trim()} />
      </Sheet>
    </Screen>
  );
}
