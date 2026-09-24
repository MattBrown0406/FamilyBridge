import { Ionicons } from '@expo/vector-icons';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { Body, Button, Card, H2, Label, Row, Small } from '@/components/ui';
import { askCoach, coachConfigured, looksLikeCrisis } from '@/lib/coach';
import { daysBetween, parseDay } from '@/lib/dates';
import { uid } from '@/lib/id';
import { recoveryMember } from '@/lib/scores';
import { useFamily } from '@/store/FamilyStore';
import { colors, radius, space } from '@/theme';
import type { CoachMessage } from '@/types';

const TOPICS: { label: string; icon: React.ComponentProps<typeof Ionicons>['name']; q: string }[] = [
  { label: 'Communication', icon: 'chatbubble-ellipses', q: 'How do I talk to my loved one about their drinking or drug use without it turning into a fight?' },
  { label: 'Boundaries', icon: 'shield-checkmark', q: "What's the difference between a boundary and an ultimatum? Help me write one I can actually keep." },
  { label: 'Enabling', icon: 'swap-horizontal', q: 'How do I know if I am helping or enabling? Give me real examples.' },
  { label: 'Treatment options', icon: 'medkit', q: 'Explain the levels of care — detox, residential, PHP, IOP, sober living — and how to choose.' },
  { label: 'Insurance', icon: 'document-text', q: 'How do I find out what our insurance covers for addiction treatment, and what do I do if they deny it?' },
  { label: 'Mental health', icon: 'happy', q: 'My loved one has depression and an alcohol problem. How do these affect each other and what should treatment look like?' },
  { label: 'Relapse', icon: 'refresh', q: 'I think my loved one relapsed. What should I do in the next 24 hours?' },
  { label: 'Medication (MAT)', icon: 'medical', q: 'What are medications for addiction treatment like naltrexone and buprenorphine, and are they "trading one drug for another"?' },
  { label: 'Taking care of me', icon: 'heart', q: "I'm exhausted and anxious all the time. How do I take care of myself while someone I love is in addiction?" },
  { label: 'Talking to kids', icon: 'people', q: 'How do I explain a family member\'s addiction to my children in an age-appropriate way?' },
];

export default function Coach() {
  const { state, me, mode, update } = useFamily();
  const params = useLocalSearchParams<{ reword?: string }>();
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [crisis, setCrisis] = useState(false);
  const scroll = useRef<ScrollView>(null);
  const r = recoveryMember(state);

  useEffect(() => {
    if (params.reword) {
      setText(`Help me say this in a calmer way that still gets my point across: "${params.reword}"`);
      router.setParams({ reword: undefined });
    }
  }, [params.reword]);

  const context = [
    `I am ${me.relation.toLowerCase()} (${me.role}).`,
    r && r.id !== me.id ? `My family member in recovery is ${r.relation.toLowerCase()}, ${daysBetween(parseDay(state.recoveryStartDay), new Date())} days into recovery.` : null,
    r && r.id === me.id ? `I am the one in recovery, ${daysBetween(parseDay(state.recoveryStartDay), new Date())} days in.` : null,
    `Our family: ${state.members.filter((m) => m.role !== 'professional').map((m) => m.relation).join(', ')}.`,
  ]
    .filter(Boolean)
    .join(' ');

  const push = (m: Omit<CoachMessage, 'id' | 'at'>) => {
    const msg = { ...m, id: uid(), at: new Date().toISOString() };
    update((s) => ({ ...s, coach: [...s.coach, msg] }));
    return msg;
  };

  const send = async (q = text) => {
    const body = q.trim();
    if (!body || busy) return;
    setText('');
    if (looksLikeCrisis(body)) setCrisis(true);
    const mine = push({ from: 'me', text: body });
    setTimeout(() => scroll.current?.scrollToEnd({ animated: true }), 50);
    if (!coachConfigured || mode !== 'synced') {
      push({ from: 'coach', text: mode === 'demo' ? "The Coach is available once you create a FamilyBridge account (Tools → Family Members → Leave demo). If this is urgent, tap SOS at the top for crisis lines." : "I'm not connected yet. If this is urgent, tap SOS at the top for crisis lines." });
      return;
    }
    setBusy(true);
    try {
      const reply = await askCoach([...state.coach, mine], context);
      push({ from: 'coach', text: reply });
    } catch (e) {
      push({ from: 'coach', text: `Sorry — I couldn't answer just now (${e instanceof Error ? e.message : 'network error'}). Please try again.` });
    } finally {
      setBusy(false);
      setTimeout(() => scroll.current?.scrollToEnd({ animated: true }), 50);
    }
  };

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: colors.bg }} behavior={Platform.OS === 'ios' ? 'padding' : undefined} keyboardVerticalOffset={90}>
      <ScrollView ref={scroll} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        {crisis ? (
          <Card tint={colors.coralSoft}>
            <Row style={{ alignItems: 'flex-start' }}>
              <Ionicons name="warning" size={20} color={colors.coral} />
              <View style={{ flex: 1, gap: 6 }}>
                <Body style={{ fontWeight: '800', color: colors.coral }}>If someone is in danger right now, don't wait on an app.</Body>
                <Small style={{ color: colors.ink }}>Call 911 · Call or text 988 · Use Narcan for a suspected opioid overdose.</Small>
                <Button small kind="danger" icon="call" title="Open crisis options" onPress={() => router.push('/tools/crisis')} />
              </View>
            </Row>
          </Card>
        ) : null}

        {state.coach.length === 0 ? (
          <View style={{ gap: space(4) }}>
            <View style={{ alignItems: 'center', gap: space(2), paddingVertical: space(4) }}>
              <View style={styles.orb}>
                <Ionicons name="sparkles" size={28} color="#fff" />
              </View>
              <H2 style={{ fontSize: 20 }}>Ask the FamilyBridge Coach</H2>
              <Small style={{ textAlign: 'center', maxWidth: 440 }}>
                Private, judgment-free guidance on addiction, alcoholism, mental health, treatment, insurance, communication and boundaries — 24/7.
              </Small>
            </View>
            <Label>Start with a topic</Label>
            <View style={styles.topics}>
              {TOPICS.map((t) => (
                <Pressable key={t.label} onPress={() => send(t.q)} style={({ pressed }) => [styles.topic, { opacity: pressed ? 0.7 : 1 }]}>
                  <Ionicons name={t.icon} size={18} color={colors.bridge} />
                  <Text style={styles.topicText}>{t.label}</Text>
                </Pressable>
              ))}
            </View>
          </View>
        ) : (
          state.coach.map((m) => (
            <View key={m.id} style={[styles.bubble, m.from === 'me' ? styles.me : styles.bot]}>
              {m.from === 'coach' ? (
                <Row style={{ gap: 6, marginBottom: 4 }}>
                  <Ionicons name="sparkles" size={13} color={colors.bridge} />
                  <Text style={{ fontSize: 12, fontWeight: '800', color: colors.bridge }}>Coach</Text>
                </Row>
              ) : null}
              <Text style={{ color: m.from === 'me' ? '#fff' : colors.ink, fontSize: 15, lineHeight: 22 }}>{m.text}</Text>
            </View>
          ))
        )}
        {busy ? (
          <Row style={{ paddingLeft: space(2) }}>
            <ActivityIndicator color={colors.bridge} />
            <Small>Coach is thinking…</Small>
          </Row>
        ) : null}
        {state.coach.length > 0 ? (
          <Button small kind="ghost" icon="refresh" title="New conversation" onPress={() => { update((s) => ({ ...s, coach: [] })); setCrisis(false); }} />
        ) : null}
        <Small style={{ textAlign: 'center', fontSize: 11 }}>
          The Coach offers education and support, not medical, legal or insurance advice. Never change medication without the prescriber.
        </Small>
      </ScrollView>
      <View style={styles.composer}>
        <TextInput value={text} onChangeText={setText} placeholder="Ask anything…" placeholderTextColor="#9AA5B1" style={styles.input} multiline />
        <Pressable accessibilityLabel="Ask" onPress={() => send()} disabled={!text.trim() || busy} style={[styles.sendBtn, (!text.trim() || busy) && { opacity: 0.4 }]}>
          <Ionicons name="arrow-up" size={20} color="#fff" />
        </Pressable>
      </View>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  content: { padding: space(4), gap: space(3), width: '100%', maxWidth: 760, alignSelf: 'center', paddingBottom: space(8) },
  orb: { width: 64, height: 64, borderRadius: 32, backgroundColor: colors.bridge, alignItems: 'center', justifyContent: 'center' },
  topics: { flexDirection: 'row', flexWrap: 'wrap', gap: 10 },
  topic: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: colors.card, borderWidth: 1, borderColor: colors.line, paddingHorizontal: 14, paddingVertical: 11, borderRadius: radius.md, flexGrow: 1, flexBasis: '45%' },
  topicText: { fontWeight: '700', color: colors.ink, fontSize: 14 },
  bubble: { padding: space(3.5), borderRadius: radius.md, maxWidth: '90%' },
  me: { alignSelf: 'flex-end', backgroundColor: colors.bridge, borderBottomRightRadius: 4 },
  bot: { alignSelf: 'flex-start', backgroundColor: colors.card, borderWidth: 1, borderColor: colors.line, borderBottomLeftRadius: 4 },
  composer: { flexDirection: 'row', alignItems: 'flex-end', gap: 8, padding: space(3), borderTopWidth: 1, borderTopColor: colors.line, backgroundColor: colors.card },
  input: { flex: 1, minHeight: 40, maxHeight: 120, backgroundColor: colors.bg, borderRadius: 20, paddingHorizontal: 14, paddingTop: 10, paddingBottom: 10, fontSize: 15, color: colors.ink },
  sendBtn: { width: 40, height: 40, borderRadius: 20, backgroundColor: colors.bridge, alignItems: 'center', justifyContent: 'center' },
});
