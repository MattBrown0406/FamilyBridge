import { Stack } from 'expo-router';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { callNumber } from '@/components/callNumber';
import { ConfirmButton } from '@/components/ConfirmButton';
import { Avatar, Body, Button, Card, Field, H2, IconButton, Intro, Row, Screen, Sheet, Small, TextCol } from '@/components/ui';
import { friendlyError } from '@/lib/errors';
import { withNewRow } from '@/lib/newRow';
import { uid } from '@/lib/id';
import { useFamily } from '@/store/FamilyStore';
import { colors, space } from '@/theme';
import type { CareContact } from '@/types';

export default function CareTeam() {
  const { t } = useTranslation('care');
  const { state, member, update, save: saveEdit } = useFamily();
  const [failed, setFailed] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [open, setOpen] = useState(false);
  const [name, setName] = useState('');
  const [role, setRole] = useState('');
  const [phone, setPhone] = useState('');
  // The contact being edited (null: adding a new one).
  const [editId, setEditId] = useState<string | null>(null);

  // One id across tries: a save can land and lose its answer, and trying again must not add a second row.
  const newId = useRef<string | null>(null);
  const startAdd = () => {
    newId.current = null;
    setFailed(null);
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

  const save = () => {
    if (!name.trim() || saving) return;
    const fields = { name: name.trim(), role: role.trim(), phone: phone.trim() || undefined };
    setFailed(null);
    setSaving(true);
    // The sheet stays until the answer: a refused save keeps what was typed and says why.
    void saveEdit((s) => ({
      ...s,
      careTeam: editId ? s.careTeam.map((c) => (c.id === editId ? { ...c, ...fields } : c)) : withNewRow(s.careTeam, { id: (newId.current ??= uid()), ...fields }, {}),
    })).then((refused) => {
      setSaving(false);
      if (refused) return setFailed(friendlyError(refused));
      setOpen(false);
      setEditId(null);
      setName('');
      setRole('');
      setPhone('');
    });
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
          {/* The name keeps its room: the number and its call button go to the next line when both don't fit. */}
          <Row wrap>
            <TextCol row>
              <Avatar member={{ id: c.id, name: c.name, role: 'professional', relation: c.role, color: colors.bridge }} />
              <View style={{ flex: 1 }}>
                <H2 style={{ fontSize: 15 }}>{c.name}</H2>
                <Small>
                  {c.role}
                  {c.forMemberId ? ` · ${t('forMember', { name: member(c.forMemberId)?.name })}` : ''}
                </Small>
              </View>
            </TextCol>
            {c.phone ? (
              <Row style={{ gap: space(2) }}>
                <Body style={{ color: colors.muted }}>{c.phone}</Body>
                <IconButton icon="call" label={t('callName', { name: c.name })} onPress={() => callNumber(c.phone!)} />
              </Row>
            ) : null}
          </Row>
          <Row style={{ gap: 8, flexWrap: 'wrap' }}>
            <Button small kind="ghost" icon="create-outline" title={t('common:actions.edit')} onPress={() => startEdit(c)} />
            <ConfirmButton icon="trash-outline" title={t('common:actions.remove')} message={t('removeConfirm', { name: c.name })} onConfirm={() => remove(c.id)} />
          </Row>
        </Card>
      ))}
      <Sheet visible={open} onClose={() => { setOpen(false); setFailed(null); }} title={editId ? t('editContact') : t('addContact')}>
        <Field label={t('fields.name')} value={name} onChangeText={setName} />
        <Field label={t('fields.role')} value={role} onChangeText={setRole} placeholder={t('fields.rolePlaceholder')} />
        <Field label={t('fields.phone')} value={phone} onChangeText={setPhone} keyboardType="phone-pad" />
        {failed ? <Small style={{ color: colors.coralDeep }}>{failed}</Small> : null}
        <Button title={t('common:actions.save')} onPress={save} disabled={saving || !name.trim()} />
      </Sheet>
    </Screen>
  );
}
