import { Stack } from 'expo-router';
import { useState } from 'react';
import { Linking, View } from 'react-native';
import { Avatar, Body, Button, Card, Field, H2, IconButton, Intro, Row, Screen, Sheet, Small } from '@/components/ui';
import { uid } from '@/lib/id';
import { useFamily } from '@/store/FamilyStore';
import { colors, space } from '@/theme';

export default function CareTeam() {
  const { state, member, update } = useFamily();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [role, setRole] = useState('');
  const [phone, setPhone] = useState('');

  const save = () => {
    if (!name.trim()) return;
    update((s) => ({ ...s, careTeam: [...s.careTeam, { id: uid(), name: name.trim(), role: role.trim(), phone: phone.trim() || undefined }] }));
    setOpen(false);
    setName('');
    setRole('');
    setPhone('');
  };

  return (
    <Screen>
      <Stack.Screen options={{ title: 'Care Team' }} />
      <Intro icon="call" color={colors.bridge}>
        Everyone who supports your family's recovery, in one place — so in a hard moment nobody is hunting for a number.
      </Intro>
      <Button title="Add contact" icon="add" onPress={() => setOpen(true)} />
      {state.careTeam.map((c) => (
        <Card key={c.id} style={{ flexDirection: 'row', alignItems: 'center', gap: space(3) }}>
          <Avatar member={{ id: c.id, name: c.name, role: 'professional', relation: c.role, color: colors.bridge }} />
          <View style={{ flex: 1 }}>
            <H2 style={{ fontSize: 15 }}>{c.name}</H2>
            <Small>
              {c.role}
              {c.forMemberId ? ` · for ${member(c.forMemberId)?.name}` : ''}
            </Small>
          </View>
          {c.phone ? (
            <>
              <Body style={{ color: colors.muted }}>{c.phone}</Body>
              <IconButton icon="call" label={`Call ${c.name}`} onPress={() => Linking.openURL(`tel:${c.phone}`)} />
            </>
          ) : null}
        </Card>
      ))}
      <Sheet visible={open} onClose={() => setOpen(false)} title="Add contact">
        <Field label="Name" value={name} onChangeText={setName} />
        <Field label="Role" value={role} onChangeText={setRole} placeholder="Therapist, sponsor, case manager…" />
        <Field label="Phone" value={phone} onChangeText={setPhone} keyboardType="phone-pad" />
        <Button title="Save" onPress={save} disabled={!name.trim()} />
      </Sheet>
    </Screen>
  );
}
