import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { FlatList, KeyboardAvoidingView, Platform, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { Avatar, Body, Button, Chips, Field, Row, Sheet, Small } from '@/components/ui';
import { dayKey, fmtDay, fmtTime } from '@/lib/dates';
import { uid } from '@/lib/id';
import { moderate, type ModerationResult } from '@/lib/moderation';
import { useFamily } from '@/store/FamilyStore';
import { colors, radius, space } from '@/theme';
import type { ChatMessage } from '@/types';

const PAUSE_WINDOWS = ['1 hour', 'Tonight', '24 hours'] as const;

export default function Chat() {
  const { state, me, member, update } = useFamily();
  const [text, setText] = useState('');
  const [check, setCheck] = useState<ModerationResult | null>(null);
  const [pauseOpen, setPauseOpen] = useState(false);
  const [pauseTopic, setPauseTopic] = useState('');
  const [pauseFor, setPauseFor] = useState<(typeof PAUSE_WINDOWS)[number]>('24 hours');
  const list = useRef<FlatList<ChatMessage>>(null);
  const messages = [...state.chat].sort((a, b) => a.at.localeCompare(b.at));

  useEffect(() => {
    const t = setTimeout(() => list.current?.scrollToEnd({ animated: false }), 50);
    return () => clearTimeout(t);
  }, [messages.length]);

  const post = (msg: Omit<ChatMessage, 'id' | 'at'>) =>
    update((s) => ({ ...s, chat: [...s.chat, { ...msg, id: uid(), at: new Date().toISOString() }] }));

  const send = (force = false) => {
    const body = text.trim();
    if (!body) return;
    const result = moderate(body);
    if (result.level === 'block') {
      setCheck(result);
      update((s) => ({ ...s, chatBlockedCount: s.chatBlockedCount + 1 }));
      return;
    }
    if (result.level === 'nudge' && !force) {
      setCheck(result);
      return;
    }
    post({ memberId: me.id, text: body });
    setText('');
    setCheck(null);
  };

  const askPause = () => {
    const topic = pauseTopic.trim();
    post({
      memberId: 'system',
      kind: 'pause',
      text: `${me.name} asked for a pause${topic ? ` on "${topic}"` : ''} — ${pauseFor.toLowerCase()}. Nobody is in trouble. We'll come back to it calmly.`,
    });
    setPauseOpen(false);
    setPauseTopic('');
  };

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: colors.bg }} behavior={Platform.OS === 'ios' ? 'padding' : undefined} keyboardVerticalOffset={90}>
      <View style={styles.guard}>
        <Ionicons name="shield-checkmark" size={14} color={colors.bridge} />
        <Small style={{ flex: 1, color: colors.bridgeDeep }}>Respect filter on · insults, profanity, threats and shaming labels won't send.</Small>
      </View>
      <FlatList
        ref={list}
        data={messages}
        keyExtractor={(m) => m.id}
        contentContainerStyle={styles.listContent}
        renderItem={({ item, index }) => {
          const prev = messages[index - 1];
          const showDay = !prev || dayKey(new Date(prev.at)) !== dayKey(new Date(item.at));
          const dayLabel = showDay ? <Text style={styles.day}>{fmtDay(dayKey(new Date(item.at)))}</Text> : null;
          if (item.memberId === 'system') {
            return (
              <View>
                {dayLabel}
                <View style={styles.system}>
                  <Ionicons name={item.kind === 'pause' ? 'hand-left' : 'information-circle'} size={16} color={colors.plum} />
                  <Small style={{ flex: 1, color: colors.plum }}>{item.text}</Small>
                </View>
              </View>
            );
          }
          const mine = item.memberId === me.id;
          const who = member(item.memberId);
          return (
            <View>
              {dayLabel}
              <View style={[styles.msgRow, mine && { flexDirection: 'row-reverse' }]}>
                {!mine ? <Avatar member={who} size={28} /> : null}
                <View style={{ maxWidth: '78%', gap: 2, alignItems: mine ? 'flex-end' : 'flex-start' }}>
                  {!mine ? <Small style={{ fontWeight: '700', color: who?.color }}>{who?.name}</Small> : null}
                  <View style={[styles.bubble, mine ? styles.mine : styles.theirs]}>
                    <Text style={{ color: mine ? '#fff' : colors.ink, fontSize: 15, lineHeight: 20 }}>{item.text}</Text>
                  </View>
                  <Small style={{ fontSize: 11 }}>{fmtTime(item.at)}</Small>
                </View>
              </View>
            </View>
          );
        }}
      />

      {check ? (
        <View style={[styles.check, { backgroundColor: check.level === 'block' ? colors.coralSoft : colors.sunriseSoft }]}>
          <Row style={{ alignItems: 'flex-start' }}>
            <Ionicons name={check.level === 'block' ? 'hand-left' : 'alert-circle'} size={20} color={check.level === 'block' ? colors.coral : colors.sunrise} />
            <View style={{ flex: 1, gap: 4 }}>
              <Body style={{ fontWeight: '700' }}>{check.level === 'block' ? "This message wasn't sent" : 'Want to soften this before sending?'}</Body>
              {check.reasons.map((r) => (
                <Small key={r}>• {r}</Small>
              ))}
              <Small style={{ color: colors.ink, marginTop: 2 }}>{check.suggestion}</Small>
            </View>
          </Row>
          <Row style={{ flexWrap: 'wrap', marginTop: space(2), gap: 8 }}>
            <Button small kind="secondary" icon="sparkles" title="Help me reword it" onPress={() => { router.push({ pathname: '/(tabs)/coach', params: { reword: text } }); setText(''); setCheck(null); }} />
            {check.level === 'nudge' ? <Button small kind="ghost" title="Send anyway" onPress={() => send(true)} /> : null}
            <Button small kind="ghost" title="Edit" onPress={() => setCheck(null)} />
          </Row>
        </View>
      ) : null}

      <View style={styles.composer}>
        <Pressable accessibilityLabel="Ask for a pause" onPress={() => setPauseOpen(true)} style={styles.pauseBtn}>
          <Ionicons name="hand-left-outline" size={20} color={colors.plum} />
        </Pressable>
        <TextInput
          value={text}
          onChangeText={(t) => { setText(t); if (check) setCheck(null); }}
          placeholder="Message your family…"
          placeholderTextColor="#9AA5B1"
          style={styles.input}
          multiline
          onSubmitEditing={() => send()}
        />
        <Pressable accessibilityLabel="Send" onPress={() => send()} style={[styles.sendBtn, !text.trim() && { opacity: 0.4 }]} disabled={!text.trim()}>
          <Ionicons name="arrow-up" size={20} color="#fff" />
        </Pressable>
      </View>

      <Sheet visible={pauseOpen} onClose={() => setPauseOpen(false)} title="Ask for a pause">
        <Body>
          A pause is a family agreement: when a conversation gets heated, anyone can call a time-out — no explanation needed — and everyone agrees to come back to it later.
        </Body>
        <Field label="What topic? (optional)" value={pauseTopic} onChangeText={setPauseTopic} placeholder="e.g. the car, last weekend" />
        <Chips options={PAUSE_WINDOWS} value={pauseFor} onChange={setPauseFor} />
        <Button title="Post pause to family" icon="hand-left" onPress={askPause} />
      </Sheet>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  guard: { flexDirection: 'row', gap: 6, alignItems: 'center', paddingHorizontal: space(4), paddingVertical: 8, backgroundColor: colors.bridgeSoft },
  listContent: { padding: space(4), gap: space(3), width: '100%', maxWidth: 760, alignSelf: 'center' },
  day: { textAlign: 'center', color: colors.muted, fontSize: 12, fontWeight: '700', marginVertical: space(2) },
  system: { flexDirection: 'row', gap: 8, alignItems: 'center', backgroundColor: colors.plumSoft, padding: space(3), borderRadius: radius.md },
  msgRow: { flexDirection: 'row', gap: 8, alignItems: 'flex-end' },
  bubble: { paddingHorizontal: 14, paddingVertical: 9, borderRadius: 18 },
  mine: { backgroundColor: colors.bridge, borderBottomRightRadius: 4 },
  theirs: { backgroundColor: colors.card, borderWidth: 1, borderColor: colors.line, borderBottomLeftRadius: 4 },
  check: { marginHorizontal: space(3), marginBottom: space(2), padding: space(3), borderRadius: radius.md },
  composer: { flexDirection: 'row', alignItems: 'flex-end', gap: 8, padding: space(3), borderTopWidth: 1, borderTopColor: colors.line, backgroundColor: colors.card },
  pauseBtn: { width: 40, height: 40, borderRadius: 20, backgroundColor: colors.plumSoft, alignItems: 'center', justifyContent: 'center' },
  input: { flex: 1, minHeight: 40, maxHeight: 120, backgroundColor: colors.bg, borderRadius: 20, paddingHorizontal: 14, paddingTop: 10, paddingBottom: 10, fontSize: 15, color: colors.ink },
  sendBtn: { width: 40, height: 40, borderRadius: 20, backgroundColor: colors.bridge, alignItems: 'center', justifyContent: 'center' },
});
