import { Ionicons } from '@expo/vector-icons';
import { useAiConsent } from '@/components/AiConsent';
import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { useHeaderHeight } from 'expo-router/react-navigation';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, KeyboardAvoidingView, Platform, Pressable, ScrollView, type ScrollViewInstance, StyleSheet, Text, TextInput, View } from 'react-native';
import { Body, Button, Card, Chips, H2, Label, Row, Small } from '@/components/ui';
import { buildBrief } from '@/lib/brief';
import { uid } from '@/lib/id';
import { serverNowMs } from '@/lib/serverClock';
import { askProAssistant, FAMILY_AI_OFF, trialAnswersLeft, type AssistantTask } from '@/lib/proAssistant';
import { useFamily } from '@/store/FamilyStore';
import { usePro } from '@/store/ProStore';
import { useCaseload } from '@/store/useCaseload';
import { colors, radius, space } from '@/theme';
import { ProNotLoaded } from '@/components/pro/ProNotLoaded';
import { orgPaid } from '@/lib/chatRelease';

const TASKS: AssistantTask[] = ['summary', 'draft_message', 'next_steps', 'session_prep', 'handoff', 'note_dap', 'note_soap'];

export default function Assistant() {
  const ai = useAiConsent();
  // Measured, so the composer clears the keyboard on every iPhone (incl. Dynamic Island).
  const headerHeight = useHeaderHeight();
  const { t } = useTranslation('pro');
  const params = useLocalSearchParams<{ family?: string; task?: AssistantTask }>();
  const { mode } = useFamily();
  const { pro, me, update, refresh, logView } = usePro();
  const { rows } = useCaseload();
  const [familyId, setFamilyId] = useState<string>(params.family ?? rows[0]?.c.link.familyId ?? '');
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const scroll = useRef<ScrollViewInstance>(null);
  const live = mode === 'pro';
  // The AI Assistant is included with paid practice plans (the demo shows it).
  // With the 3 days to renew after a lapse, as the server counts it.
  const paid = !live || orgPaid(pro?.org);
  // Not paying: a few answers to try it with (the server counts; null until its first answer says how many are left).
  const [trialLeft, setTrialLeft] = useState<number | null>(null);
  const canAsk = paid || trialLeft !== 0;
  // What's left of the trial, read once (a server without the count reads as unknown: the first answer says).
  const trialOrg = live && !paid ? pro?.org.id : undefined;
  useEffect(() => {
    if (!trialOrg || !trialAnswersLeft) return;
    let on = true;
    void trialAnswersLeft(trialOrg).then((left) => {
      if (on && left !== null) setTrialLeft(left);
    });
    return () => {
      on = false;
    };
  }, [trialOrg]);
  // The caseload can load after this tab mounts: pick the first family once there is one. A family no longer in the
  // caseload (disconnected, or an old link) isn't kept chosen either: the first one is.
  useEffect(() => {
    if (rows[0] && !rows.some((r) => r.c.link.familyId === familyId)) setFamilyId(rows[0].c.link.familyId);
  }, [familyId, rows]);
  const row = rows.find((r) => r.c.link.familyId === familyId);
  // Only a family in the caseload, and only what was asked in this practice: the thread is kept per account, so after
  // moving practices a family linked to both doesn't show the old practice's summaries (older messages say no practice).
  const orgId = pro?.org.id;
  const thread = row && orgId ? (pro?.assistant ?? []).filter((m) => m.orgId === orgId && m.familyId === familyId) : [];
  // The family decides, per practice, whether AI may be used on what they share (off by default; the demo has no AI).
  const familyAiOff = live && !!row && !row.c.link.aiAllowed;

  const push = (from: 'me' | 'ai', body: string) =>
    update((s) => ({ ...s, assistant: [...s.assistant, { id: uid(), from, text: body, at: new Date().toISOString(), familyId, orgId: s.org.id }] }));

  const run = async (task: AssistantTask | null, question?: string) => {
    if (!row || busy || !canAsk || familyAiOff) return;
    if (live && !(await ai.request())) {
      // Consent declined: the question goes back in the box.
      if (question) setText((now) => (now.trim() ? now : question));
      return;
    }
    push('me', question ?? t(`aiTasks.${task}`));
    setTimeout(() => scroll.current?.scrollToEnd({ animated: true }), 50);
    if (!live) {
      // Offline/demo: an instant rule-based brief, clearly labelled — not AI.
      push('ai', `${t('instantBriefLabel')}\n\n${buildBrief(row, t)}\n\n${t('aiNeedsAccount')}`);
      return;
    }
    setBusy(true);
    // The family's access log shows this too: the assistant reads what they share, as opening their file does.
    logView(familyId, 'used_assistant');
    try {
      push('ai', await askProAssistant(familyId, task, question, setTrialLeft));
    } catch (e) {
      if ((e as { code?: unknown } | null)?.code === FAMILY_AI_OFF) {
        // They turned it off since the last read: say so, not an error, and read the link so the screen follows.
        push('ai', t('familyAiOff'));
        refresh().catch(() => {});
      } else push('ai', t('aiError', { message: e instanceof Error ? e.message : '' }));
    } finally {
      setBusy(false);
      setTimeout(() => scroll.current?.scrollToEnd({ animated: true }), 50);
    }
  };

  // Deep link from a family file ("Weekly summary", etc.): select that family and run the task once. Each new
  // shortcut selects its family again, also when it's the family of the last one and another chip was picked since.
  const handled = useRef<string | null>(null);
  const shortcutTask = params.task && TASKS.includes(params.task) ? params.task : null;
  useEffect(() => {
    if (params.family && params.family !== familyId) setFamilyId(params.family);
  }, [params.family, params.task]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    // A task this screen doesn't know (an old or mistyped link) runs nothing.
    if (params.task && !shortcutTask) return;
    const key = params.family && shortcutTask ? `${params.family}:${shortcutTask}` : null;
    if (!key || handled.current === key || !row || row.c.link.familyId !== params.family) return;
    handled.current = key;
    run(shortcutTask);
    // Clear the shortcut (family and task) so the same one, or another for this family, works again later.
    router.setParams({ family: undefined, task: undefined });
    handled.current = null;
  }, [params.family, params.task, row]); // eslint-disable-line react-hooks/exhaustive-deps

  // The practice not read yet (or the first read failed): not "the plan isn't paid".
  if (!pro) return <ProNotLoaded />;
  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: colors.bg }} behavior={Platform.OS === 'ios' ? 'padding' : undefined} keyboardVerticalOffset={headerHeight}>
      <ScrollView ref={scroll} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
        <Label>{t('pickFamily')}</Label>
        <Chips options={rows.map((r) => r.c.link.familyId)} value={familyId} onChange={setFamilyId} labels={Object.fromEntries(rows.map((r) => [r.c.link.familyId, r.c.family.familyName.replace(/^The /, '')]))} />
        {!paid && canAsk ? (
          <Card tint={colors.sunriseSoft} style={{ gap: space(2) }}>
            <Row>
              <Ionicons name="sparkles" size={18} color={colors.sunrise} />
              <Body style={{ flex: 1, fontWeight: '800' }}>{t('assistantTrial.title')}</Body>
            </Row>
            <Small style={{ color: colors.ink }}>{trialLeft === null ? t('assistantTrial.body') : t('assistantTrial.left', { count: trialLeft })}</Small>
            {me?.role === 'owner' ? <Button small kind="secondary" icon="card" title={t('billing.open')} onPress={() => router.push('/pro/billing')} /> : null}
          </Card>
        ) : null}
        {!canAsk ? (
          <Card tint={colors.sunriseSoft} style={{ gap: space(2) }}>
            <Row>
              <Ionicons name="star" size={18} color={colors.sunrise} />
              <Body style={{ flex: 1, fontWeight: '800' }}>{t('assistantPaid.title')}</Body>
            </Row>
            <Small style={{ color: colors.ink }}>{me?.role === 'owner' ? t('assistantPaid.owner') : t('assistantPaid.staff')}</Small>
            {me?.role === 'owner' ? <Button small icon="card" title={t('billing.open')} onPress={() => router.push('/pro/billing')} /> : null}
          </Card>
        ) : null}
        {familyAiOff ? (
          <Card tint={colors.bridgeSoft} style={{ gap: space(2) }}>
            <Row style={{ alignItems: 'flex-start' }}>
              <Ionicons name="lock-closed" size={16} color={colors.bridgeDeep} style={{ marginTop: 2 }} />
              <Small style={{ flex: 1, color: colors.ink }}>{t('familyAiOffBody')}</Small>
            </Row>
          </Card>
        ) : null}
        <Card tint={colors.plumSoft} style={{ gap: space(2) }}>
          <Row>
            <Ionicons name="shield-checkmark" size={16} color={colors.plum} />
            <Small style={{ flex: 1, color: colors.ink }}>{t('aiPrivacy')}</Small>
          </Row>
        </Card>
        <Row style={{ flexWrap: 'wrap', gap: 8 }}>
          {TASKS.map((k) => (
            <Button key={k} small kind="secondary" title={t(`aiTasks.${k}`)} disabled={!row || busy || !canAsk || familyAiOff} onPress={() => run(k)} />
          ))}
        </Row>

        {thread.length === 0 ? (
          <View style={{ alignItems: 'center', gap: space(2), paddingVertical: space(8) }}>
            <View style={styles.orb}>
              <Ionicons name="sparkles" size={26} color="#fff" />
            </View>
            <H2>{t('assistantTitle')}</H2>
            <Small style={{ textAlign: 'center', maxWidth: 420 }}>{t('assistantBody')}</Small>
          </View>
        ) : (
          thread.map((m) => (
            <View key={m.id} style={[styles.bubble, m.from === 'me' ? styles.me : styles.ai]}>
              <Text style={{ color: m.from === 'me' ? '#fff' : colors.ink, fontSize: 15, lineHeight: 22 }}>{m.text}</Text>
            </View>
          ))
        )}
        {busy ? (
          <Row>
            <ActivityIndicator color={colors.plum} />
            <Small>{t('thinking')}</Small>
          </Row>
        ) : null}
      </ScrollView>
      <View style={styles.composer}>
        <TextInput value={text} onChangeText={setText} placeholder={t('askPlaceholder')} placeholderTextColor="#9AA5B1" style={styles.input} multiline />
        <Pressable accessibilityRole="button" accessibilityLabel={t('common:actions.send')} disabled={!text.trim() || busy || !row || !canAsk || familyAiOff} onPress={() => { const q = text.trim(); setText(''); run(null, q); }} style={[styles.send, (!text.trim() || busy) && { opacity: 0.4 }]}>
          <Ionicons name="arrow-up" size={20} color="#fff" />
        </Pressable>
      </View>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  content: { padding: space(4), gap: space(3), width: '100%', maxWidth: 760, alignSelf: 'center', paddingBottom: space(10) },
  orb: { width: 56, height: 56, borderRadius: 28, backgroundColor: colors.plum, alignItems: 'center', justifyContent: 'center' },
  bubble: { padding: space(3.5), borderRadius: radius.md, maxWidth: '92%' },
  me: { alignSelf: 'flex-end', backgroundColor: colors.bridgeDeep, borderBottomRightRadius: 4 },
  ai: { alignSelf: 'flex-start', backgroundColor: colors.card, borderWidth: 1, borderColor: colors.line, borderBottomLeftRadius: 4 },
  composer: { flexDirection: 'row', alignItems: 'flex-end', gap: 8, padding: space(3), borderTopWidth: 1, borderTopColor: colors.line, backgroundColor: colors.card },
  input: { flex: 1, minHeight: 40, maxHeight: 120, backgroundColor: colors.bg, borderRadius: 20, paddingHorizontal: 14, paddingTop: 10, paddingBottom: 10, fontSize: 15, color: colors.ink },
  send: { width: 40, height: 40, borderRadius: 20, backgroundColor: colors.plum, alignItems: 'center', justifyContent: 'center' },
});
