import { Stack } from 'expo-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { callNumber } from '@/components/callNumber';
import { ConfirmButton } from '@/components/ConfirmButton';
import { Avatar, Body, Button, Card, Field, H2, IconButton, Intro, Row, Screen, Sheet, Small } from '@/components/ui';
import { friendlyError } from '@/lib/errors';
import { uid } from '@/lib/id';
import { useFamily } from '@/store/FamilyStore';
import { colors, space } from '@/theme';
import type { CareContact } from '@/types';

export default function CareTeam() {
  const { t } = useTranslation('care');
  const { state, member, update, save: saveFamily } = useFamily();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [role, setRole] = useState('');
  const [phone, setPhone] = useState('');
  // Saving waits for the store: a refused save keeps the sheet and what was typed, with the reason.
  const [saving, setSaving] = useState(false);
  const [saveErr, setSaveErr] = useState<string | null>(null);
  // The contact being edited (null: adding a new one).
  const [editId, setEditId] = useState<string | null>(null);

  const startAdd = () => {
    setEditId(null);
    setName('');
    setRole('');
    setPhone('');
    setOpen(true);
  };
  const startEdit = (c: CareContact) => {
    setEditId(c.id);
    setName(c.name);
    setRole(c.role);
    setPhone(c.phone ?? '');
    setOpen(true);
  };

  const save = async () => {
    if (!name.trim() || saving) return;
    const fields = { name: name.trim(), role: role.trim(), phone: phone.trim() || undefined };
    setSaving(true);
    setSaveErr(null);
    // An edit of a contact removed on another device saves nothing: the sheet stays open with the typed edit and says so.
    let gone = false;
    const refused = await saveFamily((s) => {
      gone = !!editId && !s.careTeam.some((c) => c.id === editId);
      if (gone) return s;
      return { ...s, careTeam: editId ? s.careTeam.map((c) => (c.id === editId ? { ...c, ...fields } : c)) : [...s.careTeam, { id: uid(), ...fields }] };
    });
    setSaving(false);
    if (refused) return setSaveErr(friendlyError(refused));
    if (gone) return setSaveErr(t('common:errors.changedElsewhere'));
    setOpen(false);
    setEditId(null);
    setName('');
    setRole('');
    setPhone('');
  };

  // A wrong number (for example one read from an aftercare document) can be removed so it isn't dialled again.
  const remove = (id: string) => update((s) => ({ ...s, careTeam: s.careTeam.filter((c) => c.id !== id) }));

  return (
    <Screen>
      <Stack.Screen options={{ title: t('title') }} />
      <Intro icon="call" color={colors.bridge}>
        {t('intro')}
      </Intro>
      <Button title={t('addContact')} icon="add" onPress={startAdd} />
      {state.careTeam.map((c) => (
        <Card key={c.id} style={{ gap: space(2) }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: space(3) }}>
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
          </View>
          <Row style={{ gap: 8, flexWrap: 'wrap' }}>
            <Button small kind="ghost" icon="create-outline" title={t('common:actions.edit')} onPress={() => startEdit(c)} />
            <ConfirmButton icon="trash-outline" title={t('common:actions.remove')} message={t('removeConfirm', { name: c.name })} onConfirm={() => remove(c.id)} />
          </Row>
        </Card>
      ))}
      <Sheet visible={open} onClose={() => { setOpen(false); setSaveErr(null); }} title={editId ? t('editContact') : t('addContact')}>
        <Field label={t('fields.name')} value={name} onChangeText={setName} />
        <Field label={t('fields.role')} value={role} onChangeText={setRole} placeholder={t('fields.rolePlaceholder')} />
        <Field label={t('fields.phone')} value={phone} onChangeText={setPhone} keyboardType="phone-pad" />
        {saveErr ? <Small style={{ color: colors.coralDeep }}>{saveErr}</Small> : null}
        <Button title={saving ? t('common:actions.oneMoment') : t('common:actions.save')} onPress={save} disabled={!name.trim() || saving} />
      </Sheet>
    </Screen>
  );
}
