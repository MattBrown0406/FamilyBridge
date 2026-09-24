import { Ionicons } from '@expo/vector-icons';
import { Stack } from 'expo-router';
import { useState } from 'react';
import { View } from 'react-native';
import { Body, Button, Card, Field, H2, IconButton, Intro, Row, Screen, Section, Small } from '@/components/ui';
import { relTime } from '@/lib/dates';
import { useFamily } from '@/store/FamilyStore';
import { colors, space } from '@/theme';
import type { RelapsePlan } from '@/types';

export default function RelapsePlanScreen() {
  const { state, update } = useFamily();
  const plan = state.relapsePlan;
  const [sign, setSign] = useState('');
  const [who, setWho] = useState('');
  const [action, setAction] = useState('');
  const [wont, setWont] = useState('');

  const set = (fn: (p: RelapsePlan) => RelapsePlan) => update((s) => ({ ...s, relapsePlan: { ...fn(s.relapsePlan), updatedAt: new Date().toISOString() } }));

  return (
    <Screen>
      <Stack.Screen options={{ title: 'Relapse Response Plan' }} />
      <Intro icon="git-branch" color={colors.coral}>
        Relapse is common and it's information, not the end. Deciding now — while everyone is calm — what you'll each do means no panic, no blame and a faster return to recovery.
      </Intro>
      {plan.updatedAt ? <Small>Last updated {relTime(plan.updatedAt)}</Small> : null}

      <Section title="Early warning signs we watch for">
        <Card style={{ gap: 10 }}>
          {plan.warningSigns.map((w, i) => (
            <Row key={i} style={{ justifyContent: 'space-between' }}>
              <Row style={{ flex: 1 }}>
                <Ionicons name="eye" size={16} color={colors.sunrise} />
                <Body style={{ flex: 1 }}>{w}</Body>
              </Row>
              <IconButton icon="close" color={colors.muted} label="Remove" onPress={() => set((p) => ({ ...p, warningSigns: p.warningSigns.filter((_, j) => j !== i) }))} />
            </Row>
          ))}
          <Row>
            <View style={{ flex: 1 }}>
              <Field value={sign} onChangeText={setSign} placeholder="Add a warning sign" />
            </View>
            <Button small title="Add" onPress={() => { if (sign.trim()) set((p) => ({ ...p, warningSigns: [...p.warningSigns, sign.trim()] })); setSign(''); }} />
          </Row>
        </Card>
      </Section>

      <Section title="If it happens — who does what">
        {plan.steps.map((st, i) => (
          <Card key={i} style={{ flexDirection: 'row', gap: space(3), alignItems: 'flex-start' }}>
            <View style={{ width: 28, height: 28, borderRadius: 14, backgroundColor: colors.coral, alignItems: 'center', justifyContent: 'center' }}>
              <H2 style={{ color: '#fff', fontSize: 14 }}>{i + 1}</H2>
            </View>
            <View style={{ flex: 1 }}>
              <H2 style={{ fontSize: 15 }}>{st.who}</H2>
              <Body>{st.action}</Body>
            </View>
            <IconButton icon="close" color={colors.muted} label="Remove step" onPress={() => set((p) => ({ ...p, steps: p.steps.filter((_, j) => j !== i) }))} />
          </Card>
        ))}
        <Card style={{ gap: 8 }}>
          <Field value={who} onChangeText={setWho} placeholder="Who (e.g. Mom, Jordan, Family)" />
          <Field value={action} onChangeText={setAction} placeholder="Does what" />
          <Button small title="Add step" onPress={() => { if (who.trim() && action.trim()) set((p) => ({ ...p, steps: [...p.steps, { who: who.trim(), action: action.trim() }] })); setWho(''); setAction(''); }} />
        </Card>
      </Section>

      <Section title="What we agree NOT to do">
        <Card style={{ gap: 10 }}>
          {plan.whatWeWillNotDo.map((w, i) => (
            <Row key={i} style={{ justifyContent: 'space-between' }}>
              <Row style={{ flex: 1 }}>
                <Ionicons name="close-circle" size={16} color={colors.coral} />
                <Body style={{ flex: 1 }}>{w}</Body>
              </Row>
              <IconButton icon="close" color={colors.muted} label="Remove" onPress={() => set((p) => ({ ...p, whatWeWillNotDo: p.whatWeWillNotDo.filter((_, j) => j !== i) }))} />
            </Row>
          ))}
          <Row>
            <View style={{ flex: 1 }}>
              <Field value={wont} onChangeText={setWont} placeholder="e.g. Give cash" />
            </View>
            <Button small title="Add" onPress={() => { if (wont.trim()) set((p) => ({ ...p, whatWeWillNotDo: [...p.whatWeWillNotDo, wont.trim()] })); setWont(''); }} />
          </Row>
        </Card>
      </Section>
    </Screen>
  );
}
