import { Ionicons } from '@expo/vector-icons';
import { isLinkLive } from '@/store/careMap';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { useHeaderHeight } from '@react-navigation/elements';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import { Body, Button, Card, H2, Label, Pill, Row, Small } from '@/components/ui';
import { askCoach, coachConfigured, looksLikeCrisis } from '@/lib/coach';
import { daysBetween, parseDay } from '@/lib/dates';
import { uid } from '@/lib/id';
import { recoveryMember } from '@/lib/scores';
import { useFamily } from '@/store/FamilyStore';
import { colors, radius, space } from '@/theme';
import type { CoachMessage } from '@/types';

const TOPICS: { id: string; icon: React.ComponentProps<typeof Ionicons>['name'] }[] = [
  { id: 'communication', icon: 'chatbubble-ellipses' },
  { id: 'boundaries', icon: 'shield-checkmark' },
  { id: 'enabling', icon: 'swap-horizontal' },
  { id: 'treatment', icon: 'medkit' },
  { id: 'insurance', icon: 'document-text' },
  { id: 'mentalHealth', icon: 'happy' },
  { id: 'relapse', icon: 'refresh' },
  { id: 'mat', icon: 'medical' },
  { id: 'selfCare', icon: 'heart' },
  { id: 'kids', icon: 'people' },
];

export default function Coach() {
  // Measured, so the composer clears the keyboard on every iPhone (incl. Dynamic Island).
  const headerHeight = useHeaderHeight();
  const { t } = useTranslation('coach');
  const { state, me, mode, update } = useFamily();
  const params = useLocalSearchParams<{ reword?: string }>();
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [crisis, setCrisis] = useState(false);
  const scroll = useRef<ScrollView>(null);
  const r = recoveryMember(state);

  useEffect(() => {
    if (params.reword) {
      setText(t('rewordPrompt', { text: params.reword }));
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
      push({ from: 'coach', text: mode === 'demo' ? t('demoUnavailable') : t('notConnected') });
      return;
    }
    setBusy(true);
    try {
      const reply = await askCoach([...state.coach, mine], context);
      push({ from: 'coach', text: reply });
    } catch (e) {
      push({ from: 'coach', text: t('error', { message: e instanceof Error ? e.message : t('networkError') }) });
    } finally {
      setBusy(false);
      setTimeout(() => scroll.current?.scrollToEnd({ animated: true }), 50);
    }
  };

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: colors.bg }} behavior={Platform.OS === 'ios' ? 'padding' : undefined} keyboardVerticalOffset={headerHeight}>
      <ScrollView ref={scroll} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        {crisis ? (
          <Card tint={colors.coralSoft}>
            <Row style={{ alignItems: 'flex-start' }}>
              <Ionicons name="warning" size={20} color={colors.coral} />
              <View style={{ flex: 1, gap: 6 }}>
                <Body style={{ fontWeight: '800', color: colors.coral }}>{t('crisis.title')}</Body>
                <Small style={{ color: colors.ink }}>{t('crisis.body')}</Small>
                <Button small kind="danger" icon="call" title={t('crisis.open')} onPress={() => router.push('/tools/crisis')} />
              </View>
            </Row>
          </Card>
        ) : null}

        {(state.care?.links ?? []).some((l) => isLinkLive(l) && l.guidance) ? (
          <Pill
            icon="briefcase"
            color={colors.plum}
            text={t('careTeam:coachFollows', { name: state.care?.orgs.find((o) => o.id === state.care?.links.find((l) => isLinkLive(l) && l.guidance)?.orgId)?.name ?? '' })}
          />
        ) : null}
        {state.coach.length === 0 ? (
          <View style={{ gap: space(4) }}>
            <View style={{ alignItems: 'center', gap: space(2), paddingVertical: space(4) }}>
              <View style={styles.orb}>
                <Ionicons name="sparkles" size={28} color="#fff" />
              </View>
              <H2 style={{ fontSize: 20 }}>{t('empty.title')}</H2>
              <Small style={{ textAlign: 'center', maxWidth: 440 }}>
                {t('empty.subtitle')}
              </Small>
            </View>
            <Label>{t('empty.startWithTopic')}</Label>
            <View style={styles.topics}>
              {TOPICS.map((topic) => (
                <Pressable key={topic.id} onPress={() => send(t(`topics.${topic.id}.q`))} style={({ pressed }) => [styles.topic, { opacity: pressed ? 0.7 : 1 }]}>
                  <Ionicons name={topic.icon} size={18} color={colors.bridge} />
                  <Text style={styles.topicText}>{t(`topics.${topic.id}.label`)}</Text>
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
                  <Text style={{ fontSize: 12, fontWeight: '800', color: colors.bridge }}>{t('coachName')}</Text>
                </Row>
              ) : null}
              <Text style={{ color: m.from === 'me' ? '#fff' : colors.ink, fontSize: 15, lineHeight: 22 }}>{m.text}</Text>
            </View>
          ))
        )}
        {busy ? (
          <Row style={{ paddingLeft: space(2) }}>
            <ActivityIndicator color={colors.bridge} />
            <Small>{t('thinking')}</Small>
          </Row>
        ) : null}
        {state.coach.length > 0 ? (
          <Button small kind="ghost" icon="refresh" title={t('newConversation')} onPress={() => { update((s) => ({ ...s, coach: [] })); setCrisis(false); }} />
        ) : null}
        <Small style={{ textAlign: 'center', fontSize: 11 }}>
          {t('disclaimer')}
        </Small>
      </ScrollView>
      <View style={styles.composer}>
        <TextInput value={text} onChangeText={setText} placeholder={t('placeholder')} placeholderTextColor="#9AA5B1" style={styles.input} multiline />
        <Pressable accessibilityLabel={t('ask')} onPress={() => send()} disabled={!text.trim() || busy} style={[styles.sendBtn, (!text.trim() || busy) && { opacity: 0.4 }]}>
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
