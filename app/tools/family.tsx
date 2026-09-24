import { Stack, router } from 'expo-router';
import { useState } from 'react';
import { Alert, Platform, Pressable, Share, View } from 'react-native';
import { LanguagePicker } from '@/components/LanguagePicker';
import { PendingApprovals } from '@/components/PendingApprovals';
import { Avatar, Body, Button, Card, Chips, Field, H2, Intro, Label, Pill, Row, Screen, Section, Sheet, Small } from '@/components/ui';
import { dayKey, fmtDay } from '@/lib/dates';
import { uid } from '@/lib/id';
import { useFamily } from '@/store/FamilyStore';
import { colors, memberPalette, space } from '@/theme';
import type { Role } from '@/types';

const ROLES: readonly Role[] = ['recovery', 'parent', 'spouse', 'sibling', 'child', 'grandparent', 'professional'];
const ROLE_LABEL: Record<Role, string> = { recovery: 'In recovery', parent: 'Parent', spouse: 'Spouse / partner', sibling: 'Sibling', child: 'Adult child', grandparent: 'Grandparent', professional: 'Professional' };

export default function Family() {
  const { state, me, mode, update, reset, signOut, leaveDemo } = useFamily();
  const synced = mode === 'synced';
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
    if (synced) return; // Real accounts: everyone sees the app as themselves.
    update((s) => ({ ...s, currentMemberId: id }));
    router.back();
  };

  const shareInvite = () => {
    const message = `Join our family on FamilyBridge. Download the app, create an account, choose "Join my family" and enter code ${state.inviteCode}`;
    if (Platform.OS === 'web') {
      const nav = globalThis.navigator as Navigator | undefined;
      if (nav?.share) nav.share({ text: message }).catch(() => {});
      else nav?.clipboard?.writeText(message).then(() => Alert.alert('Copied', 'Invite message copied to clipboard.')).catch(() => {});
    } else {
      Share.share({ message }).catch(() => {});
    }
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
      {synced ? (
        <Card tint={colors.bridgeSoft} style={{ gap: space(2) }}>
          <Label>Family invite code</Label>
          <H2 style={{ fontSize: 30, letterSpacing: 4, color: colors.bridgeDeep }}>{state.inviteCode}</H2>
          <Small style={{ color: colors.ink }}>Each person downloads FamilyBridge, creates their own account, taps "Join my family" and enters this code.</Small>
          <Button small icon="share-outline" title="Share invite" onPress={shareInvite} />
        </Card>
      ) : (
        <Intro icon="people" color={colors.bridge}>
          Demo mode: tap a person to see FamilyBridge through their eyes. With a real account, each person signs in on their own phone.
        </Intro>
      )}
      <PendingApprovals />
      <Section title={state.familyName}>
        {state.members.map((m) => (
          <Pressable key={m.id} onPress={() => switchTo(m.id)}>
            <Card style={{ flexDirection: 'row', alignItems: 'center', gap: space(3), borderColor: m.id === me.id ? m.color : colors.line, borderWidth: m.id === me.id ? 2 : 1 }}>
              <Avatar member={m} size={40} />
              <View style={{ flex: 1 }}>
                <H2 style={{ fontSize: 16 }}>{m.name}</H2>
                <Small>{m.relation}</Small>
              </View>
              {m.id === me.id ? <Pill text={synced ? 'You' : 'Viewing as'} color={m.color} /> : synced && !m.userId ? <Pill text="No account" color={colors.muted} /> : <Pill text={ROLE_LABEL[m.role]} color={colors.muted} />}
            </Card>
          </Pressable>
        ))}
      </Section>
      <Button title={synced ? 'Add someone without a phone' : 'Add a family member'} kind={synced ? 'secondary' : 'primary'} icon="person-add" onPress={() => setOpen(true)} />

      <Section title="Language · Idioma">
        <LanguagePicker />
      </Section>

      <Section title="FamilyBridge Plus">
        <Pressable onPress={() => router.push('/tools/subscription')}>
          <Card tint={colors.sunriseSoft} style={{ flexDirection: 'row', alignItems: 'center', gap: space(3) }}>
            <Pill text={state.premium ? 'Active' : 'Free'} color={state.premium ? colors.sage : colors.sunrise} icon="star" />
            <Body style={{ flex: 1 }}>{state.premium ? 'Your family has Plus.' : 'More AI Coach for the whole family.'}</Body>
          </Card>
        </Pressable>
      </Section>

      <Section title="Recovery date">
        <Card style={{ gap: 8 }}>
          <Body>Sobriety counted from {fmtDay(state.recoveryStartDay)}</Body>
          <Field value={state.recoveryStartDay} onChangeText={(t) => /^\d{4}-\d{2}-\d{2}$/.test(t) && update((s) => ({ ...s, recoveryStartDay: t }))} placeholder="YYYY-MM-DD" />
          <Small>A reset date is not a failure — every day counts. Use format YYYY-MM-DD.</Small>
          <Button small kind="secondary" title="Start from today" onPress={() => update((s) => ({ ...s, recoveryStartDay: dayKey() }))} />
        </Card>
      </Section>

      {synced ? (
        <Button title="Sign out" kind="ghost" icon="log-out-outline" onPress={signOut} />
      ) : (
        <>
          <Button title="Reset demo data" kind="ghost" icon="refresh" onPress={resetDemo} />
          <Button title="Leave demo — create a real account" kind="ghost" icon="log-in-outline" onPress={leaveDemo} />
        </>
      )}

      <Sheet visible={open} onClose={() => setOpen(false)} title={synced ? 'Add someone without a phone' : 'Add family member'}>
        {synced ? <Small>For a younger child or someone who won't use the app. Everyone else should join with the invite code so they have their own login.</Small> : null}
        <Field label="Name" value={name} onChangeText={setName} />
        <Label>Role</Label>
        <Chips options={ROLES} value={role} onChange={setRole} labels={ROLE_LABEL} />
        <Field label="Relationship (optional)" value={relation} onChangeText={setRelation} placeholder="e.g. Aunt, Stepdad, Therapist" />
        <Button title="Add" onPress={add} disabled={!name.trim()} />
      </Sheet>
    </Screen>
  );
}
