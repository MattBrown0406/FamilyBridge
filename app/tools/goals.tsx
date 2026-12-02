import { Ionicons } from '@expo/vector-icons';
import { Stack } from 'expo-router';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { ConfirmButton } from '@/components/ConfirmButton';
import { Avatar, Body, Button, Card, Field, H2, Intro, isPickable, Label, MemberPicker, Pill, Progress, Row, Screen, Sheet, Small, TextCol } from '@/components/ui';
import { friendlyError } from '@/lib/errors';
import { uid } from '@/lib/id';
import { withNewRow } from '@/lib/newRow';
import { useFamily } from '@/store/FamilyStore';
import { colors, space } from '@/theme';
import { ChoicePressable } from '@/components/ChoicePressable';

export default function Goals() {
  const { t } = useTranslation('goals');
  const { state, me, member, update, save: saveEdit } = useFamily();
  const [open, setOpen] = useState(false);
  const [pickedOwner, setOwner] = useState<string>(me.id);
  // The first render can run on demo data; once the real family loads, an id from it is no longer a choice.
  const owner = isPickable(state.members, pickedOwner) ? pickedOwner : me.id;
  const [family, setFamily] = useState(false);
  const [title, setTitle] = useState('');
  const [why, setWhy] = useState('');
  const [steps, setSteps] = useState('');
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  // Holds off a second tap made before the re-render that disables the button.
  const inFlight = useRef(false);
  // One id across tries: a save can land and lose its answer, and trying again must not add a second row.
  const newId = useRef<string | null>(null);

  const toggle = (gid: string, i: number) =>
    update((s) => ({ ...s, goals: s.goals.map((g) => (g.id === gid ? { ...g, steps: g.steps.map((st, j) => (j === i ? { ...st, done: !st.done } : st)) } : g)) }));

  const remove = (gid: string) => update((s) => ({ ...s, goals: s.goals.filter((g) => g.id !== gid) }));

  const save = () => {
    if (!title.trim() || inFlight.current) return;
    const list = steps.split('\n').map((t) => t.trim()).filter(Boolean).map((text) => ({ text, done: false }));
    inFlight.current = true;
    setSaving(true);
    setFailed(null);
    // The sheet stays until the answer: a refused save keeps what was typed and says why.
    const id = (newId.current ??= uid());
    void saveEdit((s) => {
      const goals = withNewRow(s.goals, { id, title: title.trim(), why: why.trim(), ownerId: family ? 'family' : owner, steps: list });
      return goals === s.goals ? s : { ...s, goals };
    }).then((refused) => {
      inFlight.current = false;
      setSaving(false);
      if (refused) return setFailed(friendlyError(refused));
      setOpen(false);
      clearForm();
    });
  };

  const clearForm = () => {
    newId.current = null;
    setTitle('');
    setWhy('');
    setSteps('');
  };
  // Back on the list after a lost answer: it saved, so the form starts fresh and the next entry gets its own id.
  const openSheet = () => {
    if (state.goals.some((x) => x.id === newId.current)) clearForm();
    setOpen(true);
  };

  return (
    <Screen>
      <Stack.Screen options={{ title: t('title') }} />
      <Intro icon="flag" color={colors.sunrise}>
        {t('intro')}
      </Intro>
      <Button title={t('addGoal')} icon="add" onPress={openSheet} />
      {state.goals.map((g) => {
        const done = g.steps.filter((s) => s.done).length;
        const who = g.ownerId === 'family' ? undefined : member(g.ownerId);
        return (
          <Card key={g.id} style={{ gap: space(3) }}>
            <Row wrap style={{ alignItems: 'flex-start' }}>
              {who ? <Avatar member={who} /> : <View style={{ width: 34, height: 34, borderRadius: 17, backgroundColor: colors.sunriseSoft, alignItems: 'center', justifyContent: 'center' }}><Ionicons name="people" size={18} color={colors.sunrise} /></View>}
              <TextCol style={{ gap: 2 }}>
                <H2>{g.title}</H2>
                <Small>{who ? t('ownerGoal', { name: who.name }) : t('familyGoal')}</Small>
              </TextCol>
              <Pill text={`${done}/${g.steps.length}`} color={colors.sunrise} />
            </Row>
            {g.why ? <Body style={{ color: colors.muted, fontStyle: 'italic' }}>{t('why', { why: g.why })}</Body> : null}
            <Progress value={g.steps.length ? done / g.steps.length : 0} color={colors.sunrise} />
            {g.steps.map((st, i) => (
              <ChoicePressable key={i} accessibilityRole="checkbox" aria-checked={st.done} accessibilityLabel={st.text} onPress={() => toggle(g.id, i)} style={{ flexDirection: 'row', gap: 10, alignItems: 'center' }}>
                <Ionicons name={st.done ? 'checkbox' : 'square-outline'} size={22} color={st.done ? colors.sage : colors.muted} />
                <Body style={st.done ? { flex: 1, textDecorationLine: 'line-through', color: colors.muted } : { flex: 1 }}>{st.text}</Body>
              </ChoicePressable>
            ))}
            <Row style={{ justifyContent: 'flex-end', borderTopWidth: 1, borderTopColor: colors.line, paddingTop: space(2.5) }}>
              <ConfirmButton title={t('common:actions.delete')} message={t('deleteConfirm')} icon="trash-outline" onConfirm={() => remove(g.id)} />
            </Row>
          </Card>
        );
      })}
      <Sheet visible={open} onClose={() => { if (!saving) { setOpen(false); setFailed(null); } }} title={t('newGoal')}>
        <Row style={{ gap: 8 }}>
          <Button small kind={!family ? 'primary' : 'secondary'} title={t('personal')} onPress={() => setFamily(false)} />
          <Button small kind={family ? 'primary' : 'secondary'} title={t('wholeFamily')} onPress={() => setFamily(true)} />
        </Row>
        {!family ? (
          <>
            <Label>{t('whose')}</Label>
            <MemberPicker value={owner} onChange={setOwner} />
          </>
        ) : null}
        <Field label={t('goalLabel')} value={title} onChangeText={setTitle} placeholder={t('goalPlaceholder')} />
        <Field label={t('whyLabel')} value={why} onChangeText={setWhy} multiline />
        <Field label={t('stepsLabel')} value={steps} onChangeText={setSteps} multiline placeholder={t('stepsPlaceholder')} />
        {failed ? <Small style={{ color: colors.coralDeep }}>{failed}</Small> : null}
        <Button title={saving ? t('common:actions.oneMoment') : t('saveGoal')} onPress={save} disabled={saving || !title.trim()} />
      </Sheet>
    </Screen>
  );
}
