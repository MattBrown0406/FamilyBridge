import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { Card, Row, Small } from '@/components/ui';
import { looksLikeCrisis } from '@/lib/coach';
import { useFeature } from '@/lib/featureSwitches';
import { clip } from '@/lib/limits';
import { armAutoSend, TALK_QUESTION_MAX } from '@/lib/talk';
import { colors, radius, space } from '@/theme';

/**
 * Where Today sends what happened: the Coach is the front door (7.0). The words go to the Coach conversation, which
 * asks for AI consent, counts a free question and answers with buttons to the right tools (CoachNextTools). Words that
 * look like an emergency open crisis help first (the same regex check the Coach uses); the question still waits in
 * the conversation behind it.
 */
export function TellMeCard({ recovery }: { recovery: boolean }) {
  const { t } = useTranslation('nextStep');
  const [text, setText] = useState('');
  // Switch coach_front_door off: no box on Today (the Coach is still its own screen).
  const on = useFeature('coach_front_door');
  const send = () => {
    const q = text.trim();
    if (!q) return;
    setText('');
    // Only the one-time token travels: the words never sit in a link or the browser's history.
    router.push({ pathname: '/(tabs)/coach', params: { send: armAutoSend(clip(q, TALK_QUESTION_MAX)) } });
    // Crisis help comes first: on top of the conversation, which shows its own crisis card as well.
    if (looksLikeCrisis(q)) router.push('/tools/crisis');
  };
  const empty = !text.trim();
  if (!on) return null;
  return (
    <Card style={{ gap: space(2.5) }}>
      <Row style={{ alignItems: 'flex-start' }}>
        <Ionicons name="chatbubble-ellipses" size={20} color={colors.bridge} />
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={styles.title}>{t('tell.title')}</Text>
          <Small>{t(recovery ? 'tell.subRecovery' : 'tell.sub')}</Small>
        </View>
      </Row>
      <View style={styles.composer}>
        <TextInput
          value={text}
          onChangeText={setText}
          placeholder={t('tell.placeholder')}
          placeholderTextColor="#9AA5B1"
          accessibilityLabel={t('tell.title')}
          multiline
          maxLength={TALK_QUESTION_MAX}
          style={styles.input}
        />
        <Pressable accessibilityRole="button" accessibilityLabel={t('tell.send')} aria-disabled={empty} disabled={empty} onPress={send} style={[styles.send, empty && { opacity: 0.4 }]}>
          <Ionicons name="arrow-up" size={20} color="#fff" />
        </Pressable>
      </View>
      <Small style={{ fontSize: 12 }}>{t('tell.private')}</Small>
    </Card>
  );
}

const styles = StyleSheet.create({
  title: { fontWeight: '800', fontSize: 16, color: colors.ink },
  composer: { flexDirection: 'row', alignItems: 'flex-end', gap: 8 },
  input: { flex: 1, minHeight: 64, maxHeight: 160, backgroundColor: colors.bg, borderRadius: radius.md, borderWidth: 1, borderColor: colors.line, paddingHorizontal: 12, paddingTop: 10, paddingBottom: 10, fontSize: 15, color: colors.ink, textAlignVertical: 'top' },
  send: { width: 44, height: 44, borderRadius: 22, backgroundColor: colors.bridge, alignItems: 'center', justifyContent: 'center' },
});
