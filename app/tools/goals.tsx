import { Ionicons } from '@expo/vector-icons';
import { Stack } from 'expo-router';
import { useState } from 'react';
import { Pressable, View } from 'react-native';
import { Avatar, Body, Button, Card, Field, H2, Intro, Label, MemberPicker, Pill, Progress, Row, Screen, Sheet, Small } from '@/components/ui';
import { uid } from '@/lib/id';
import { useFamily } from '@/store/FamilyStore';
import { colors, space } from '@/theme';

export default function Goals() {
  const { state, me, member, update } = useFamily();
  const [open, setOpen] = useState(false);
  const [owner, setOwner] = useState<string>(me.id);
  const [family, setFamily] = useState(false);
  const [title, setTitle] = useState('');
  const [why, setWhy] = useState('');
  const [steps, setSteps] = useState('');

  const toggle = (gid: string, i: number) =>
    update((s) => ({ ...s, goals: s.goals.map((g) => (g.id === gid ? { ...g, steps: g.steps.map((st, j) => (j === i ? { ...st, done: !st.done } : st)) } : g)) }));

  const save = () => {
    if (!title.trim()) return;
    const list = steps.split('\n').map((t) => t.trim()).filter(Boolean).map((text) => ({ text, done: false }));
    update((s) => ({ ...s, goals: [...s.goals, { id: uid(), title: title.trim(), why: why.trim(), ownerId: family ? 'family' : owner, steps: list }] }));
    setOpen(false);
    setTitle('');
    setWhy('');
    setSteps('');
  };

  return (
    <Screen>
      <Stack.Screen options={{ title: 'Shared Goals' }} />
      <Intro icon="flag" color={colors.sunrise}>
        Everyone in the family is working on something — not just the person in recovery. Shared goals turn "fix him" into "we're all growing."
      </Intro>
      <Button title="Add a goal" icon="add" onPress={() => setOpen(true)} />
      {state.goals.map((g) => {
        const done = g.steps.filter((s) => s.done).length;
        const who = g.ownerId === 'family' ? undefined : member(g.ownerId);
        return (
          <Card key={g.id} style={{ gap: space(3) }}>
            <Row style={{ alignItems: 'flex-start' }}>
              {who ? <Avatar member={who} /> : <View style={{ width: 34, height: 34, borderRadius: 17, backgroundColor: colors.sunriseSoft, alignItems: 'center', justifyContent: 'center' }}><Ionicons name="people" size={18} color={colors.sunrise} /></View>}
              <View style={{ flex: 1, gap: 2 }}>
                <H2>{g.title}</H2>
                <Small>{who ? `${who.name}'s goal` : 'Whole-family goal'}</Small>
              </View>
              <Pill text={`${done}/${g.steps.length}`} color={colors.sunrise} />
            </Row>
            {g.why ? <Body style={{ color: colors.muted, fontStyle: 'italic' }}>Why: {g.why}</Body> : null}
            <Progress value={g.steps.length ? done / g.steps.length : 0} color={colors.sunrise} />
            {g.steps.map((st, i) => (
              <Pressable key={i} onPress={() => toggle(g.id, i)} style={{ flexDirection: 'row', gap: 10, alignItems: 'center' }}>
                <Ionicons name={st.done ? 'checkbox' : 'square-outline'} size={22} color={st.done ? colors.sage : colors.muted} />
                <Body style={st.done ? { textDecorationLine: 'line-through', color: colors.muted } : undefined}>{st.text}</Body>
              </Pressable>
            ))}
          </Card>
        );
      })}
      <Sheet visible={open} onClose={() => setOpen(false)} title="New goal">
        <Row style={{ gap: 8 }}>
          <Button small kind={!family ? 'primary' : 'secondary'} title="Personal" onPress={() => setFamily(false)} />
          <Button small kind={family ? 'primary' : 'secondary'} title="Whole family" onPress={() => setFamily(true)} />
        </Row>
        {!family ? (
          <>
            <Label>Whose goal?</Label>
            <MemberPicker value={owner} onChange={setOwner} />
          </>
        ) : null}
        <Field label="Goal" value={title} onChangeText={setTitle} placeholder="e.g. 30 days of Al-Anon" />
        <Field label="Why it matters" value={why} onChangeText={setWhy} multiline />
        <Field label="Steps (one per line)" value={steps} onChangeText={setSteps} multiline placeholder={'Find a meeting\nGo 3 times\nGet a sponsor'} />
        <Button title="Save goal" onPress={save} disabled={!title.trim()} />
      </Sheet>
    </Screen>
  );
}
