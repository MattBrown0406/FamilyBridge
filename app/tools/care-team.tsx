import { Stack } from 'expo-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { callNumber } from '@/components/callNumber';
import { Avatar, Body, Button, Card, Field, H2, IconButton, Intro, Row, Screen, Sheet, Small } from '@/components/ui';
import { uid } from '@/lib/id';
import { useFamily } from '@/store/FamilyStore';
import { colors, space } from '@/theme';

export default function CareTeam() {
  const { t } = useTranslation('care');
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
      <Stack.Screen options={{ title: t('title') }} />
      <Intro icon="call" color={colors.bridge}>
        {t('intro')}
      </Intro>
      <Button title={t('addContact')} icon="add" onPress={() => setOpen(true)} />
      {state.careTeam.map((c) => (
        <Card key={c.id} style={{ flexDirection: 'row', alignItems: 'center', gap: space(3) }}>
          <Avatar member={{ id: c.id, name: c.name, role: 'professional', relation: c.role, color: colors.bridge }} />
          <View style={{ flex: 1 }}>
            <H2 style={{ fontSize: 15 }}>{c.name}</H2>
            <Small>
              {c.role}
              {c.forMemberId ? ` · ${t('forMember', { name: member(c.forMemberId)?.name })}` : ''}
            </Small>
          </View>
          {c.phone ? (
            <>
              <Body style={{ color: colors.muted }}>{c.phone}</Body>
              <IconButton icon="call" label={t('callName', { name: c.name })} onPress={() => callNumber(c.phone!)} />
            </>
          ) : null}
        </Card>
      ))}
      <Sheet visible={open} onClose={() => setOpen(false)} title={t('addContact')}>
        <Field label={t('fields.name')} value={name} onChangeText={setName} />
        <Field label={t('fields.role')} value={role} onChangeText={setRole} placeholder={t('fields.rolePlaceholder')} />
        <Field label={t('fields.phone')} value={phone} onChangeText={setPhone} keyboardType="phone-pad" />
        <Button title={t('common:actions.save')} onPress={save} disabled={!name.trim()} />
      </Sheet>
    </Screen>
  );
}
