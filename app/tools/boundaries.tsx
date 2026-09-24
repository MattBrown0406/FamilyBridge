import { Ionicons } from '@expo/vector-icons';
import { Stack } from 'expo-router';
import { useState } from 'react';
import { Pressable, View } from 'react-native';
import { Avatar, Body, Button, Card, Chips, Field, H2, Intro, Label, Pill, Progress, Row, Screen, Section, Sheet, Small } from '@/components/ui';
import { dayKey } from '@/lib/dates';
import { uid } from '@/lib/id';
import { boundaryAlignment, familyMembers, pct } from '@/lib/scores';
import { useFamily } from '@/store/FamilyStore';
import { colors, space } from '@/theme';
import type { Boundary, BoundaryCategory } from '@/types';

const CATS: readonly BoundaryCategory[] = ['money', 'home', 'substances', 'communication', 'safety', 'treatment'];
const CAT_ICON: Record<BoundaryCategory, React.ComponentProps<typeof Ionicons>['name']> = { money: 'wallet', home: 'home', substances: 'wine', communication: 'chatbubbles', safety: 'shield', treatment: 'medkit' };

const TEMPLATES: { cat: BoundaryCategory; if: string; then: string }[] = [
  { cat: 'money', if: 'I am asked for money', then: 'I will pay the bill directly or say no — never cash' },
  { cat: 'substances', if: 'someone comes home under the influence', then: 'they will stay elsewhere tonight and we will talk tomorrow' },
  { cat: 'communication', if: 'I am yelled at or called names', then: 'I will leave the conversation and come back when we are calm' },
  { cat: 'treatment', if: 'treatment stops being followed (skipping IOP, therapy, meds)', then: 'we will hold a family meeting within 48 hours' },
  { cat: 'home', if: 'curfew is missed without a call', then: 'car privileges pause for a week' },
  { cat: 'safety', if: 'I am worried about an overdose', then: 'I will use Narcan and call 911 — no hesitation' },
];

export default function Boundaries() {
  const { state, me, member, update } = useFamily();
  const [open, setOpen] = useState(false);
  const [cat, setCat] = useState<BoundaryCategory>('communication');
  const [ifText, setIf] = useState('');
  const [thenText, setThen] = useState('');
  const people = familyMembers(state);
  const align = boundaryAlignment(state);
  const canAnswer = me.role !== 'professional';

  const answer = (b: Boundary, a: 'agree' | 'discuss') =>
    update((s) => {
      const alreadyOnAgenda = s.agenda.some((x) => !x.done && x.source === 'boundary' && x.text.includes(b.ifText));
      return {
        ...s,
        boundaries: s.boundaries.map((x) => (x.id === b.id ? { ...x, agreements: { ...x.agreements, [me.id]: a } } : x)),
        agenda:
          a === 'discuss' && !alreadyOnAgenda
            ? [...s.agenda, { id: uid(), text: `Talk through: "If ${b.ifText}, then ${b.thenText}"`, addedBy: me.id, done: false, source: 'boundary' as const }]
            : s.agenda,
      };
    });

  const log = (b: Boundary, held: boolean) =>
    update((s) => ({ ...s, boundaries: s.boundaries.map((x) => (x.id === b.id ? { ...x, log: [...x.log, { day: dayKey(), held }] } : x)) }));

  const save = () => {
    if (!ifText.trim() || !thenText.trim()) return;
    const b: Boundary = { id: uid(), ownerId: me.id, category: cat, ifText: ifText.trim(), thenText: thenText.trim(), agreements: { [me.id]: 'agree' }, log: [] };
    update((s) => ({ ...s, boundaries: [...s.boundaries, b] }));
    setOpen(false);
    setIf('');
    setThen('');
  };

  return (
    <Screen>
      <Stack.Screen options={{ title: 'Family Agreement' }} />
      <Intro icon="shield-checkmark" color={colors.plum}>
        A boundary is what <Body style={{ fontWeight: '800' }}>I</Body> will do — not a way to control someone else. When everyone agrees ahead of time, nobody gets played against each other and follow-through gets easier.
      </Intro>
      <Card>
        <Row style={{ justifyContent: 'space-between' }}>
          <Label>Family alignment</Label>
          <H2 style={{ color: colors.plum }}>{pct(align)}</H2>
        </Row>
        <View style={{ marginTop: space(2) }}>
          <Progress value={align ?? 0} color={colors.plum} />
        </View>
      </Card>
      <Button title="Propose a boundary" icon="add" onPress={() => setOpen(true)} />

      <Section title={`Our boundaries · ${state.boundaries.length}`}>
        {state.boundaries.map((b) => {
          const owner = member(b.ownerId);
          const mine = b.agreements[me.id];
          const held = b.log.filter((l) => l.held).length;
          return (
            <Card key={b.id} style={{ gap: space(3) }}>
              <Row style={{ justifyContent: 'space-between' }}>
                <Pill text={b.category} icon={CAT_ICON[b.category]} color={colors.plum} />
                <Small>Proposed by {owner?.name}</Small>
              </Row>
              <Body style={{ fontSize: 16, lineHeight: 23 }}>
                <Body style={{ fontWeight: '800', color: colors.plum }}>If </Body>
                {b.ifText}
                <Body style={{ fontWeight: '800', color: colors.plum }}>{'\n'}then </Body>
                {b.thenText}.
              </Body>
              <Row style={{ flexWrap: 'wrap', gap: 6 }}>
                {people.map((p) => {
                  const a = b.agreements[p.id];
                  return (
                    <Row key={p.id} style={{ gap: 4 }}>
                      <Avatar member={p} size={22} />
                      <Ionicons name={a === 'agree' ? 'checkmark-circle' : a === 'discuss' ? 'chatbubble-ellipses' : 'ellipse-outline'} size={16} color={a === 'agree' ? colors.sage : a === 'discuss' ? colors.sunrise : colors.muted} />
                    </Row>
                  );
                })}
              </Row>
              {canAnswer ? (
                <Row style={{ flexWrap: 'wrap', gap: 8 }}>
                  <Button small kind={mine === 'agree' ? 'success' : 'secondary'} icon="checkmark" title={mine === 'agree' ? 'I agree' : 'Agree'} onPress={() => answer(b, 'agree')} />
                  <Button small kind={mine === 'discuss' ? 'danger' : 'secondary'} icon="chatbubbles" title="Let's discuss" onPress={() => answer(b, 'discuss')} />
                </Row>
              ) : null}
              <View style={{ borderTopWidth: 1, borderTopColor: colors.line, paddingTop: space(3), gap: 8 }}>
                <Small>
                  Follow-through log: held {held} of {b.log.length} time{b.log.length === 1 ? '' : 's'} it came up
                </Small>
                <Row style={{ gap: 8, flexWrap: 'wrap' }}>
                  <Pressable onPress={() => log(b, true)}>
                    <Pill text="It came up — we held it" icon="thumbs-up" color={colors.sage} />
                  </Pressable>
                  <Pressable onPress={() => log(b, false)}>
                    <Pill text="We didn't hold it" icon="refresh" color={colors.coral} />
                  </Pressable>
                </Row>
              </View>
            </Card>
          );
        })}
      </Section>

      <Sheet visible={open} onClose={() => setOpen(false)} title="Propose a boundary">
        <Label>Start from a template</Label>
        <View style={{ gap: 8 }}>
          {TEMPLATES.map((t) => (
            <Pressable key={t.if} onPress={() => { setCat(t.cat); setIf(t.if); setThen(t.then); }}>
              <Card style={{ padding: space(3) }}>
                <Small style={{ color: colors.ink }}>
                  If {t.if}, then {t.then}.
                </Small>
              </Card>
            </Pressable>
          ))}
        </View>
        <Label>Category</Label>
        <Chips options={CATS} value={cat} onChange={setCat} />
        <Field label="If…" value={ifText} onChangeText={setIf} placeholder="the situation" />
        <Field label="Then I / we will…" value={thenText} onChangeText={setThen} placeholder="what you will do (something you control)" />
        <Small>Tip: only set boundaries you are ready to follow through on every time. Inconsistent consequences teach that pushing works.</Small>
        <Button title="Send to family for agreement" onPress={save} disabled={!ifText.trim() || !thenText.trim()} />
      </Sheet>
    </Screen>
  );
}
