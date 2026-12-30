import { Ionicons } from '@expo/vector-icons';
import { useHeaderHeight } from 'expo-router/react-navigation';
import { Stack, router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { ExpoSpeechRecognitionModule, useSpeechRecognitionEvent } from 'expo-speech-recognition';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, AppState, KeyboardAvoidingView, Platform, Pressable, ScrollView, type ScrollViewInstance, StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import { useAiConsent } from '@/components/AiConsent';
import { PlusUpsell, usePlus } from '@/components/PlusUpsell';
import { Body, Button, Card, Chips, Empty, Field, H2, Intro, Label, Progress, Row, Screen, Small } from '@/components/ui';
import i18n from '@/i18n';
import { looksLikeCrisis } from '@/lib/coach';
import { CrisisNotice } from '@/components/safety/CrisisNotice';
import { clip } from '@/lib/limits';
import { playMp3, speakWithDevice, stopVoice } from '@/lib/practiceVoice';
import { AGES, demoDebrief, demoReply, fetchVoice, GENDERS, getDebrief, guessAge, guessGender, loadPractice, MAX_TURNS, sendLine, startPractice, TEMPERAMENTS, type Age, type Gender, type PracticeDebrief, type PracticeLine, type Temperament } from '@/lib/rehearse';
import { recoveryMember } from '@/lib/scores';
import { takeCarried } from '@/lib/talk';
import { useFamily } from '@/store/FamilyStore';
import { colors, radius, space } from '@/theme';

type Phase = 'setup' | 'chat' | 'debrief';
// `coach` marks the safety message shown when the practice pauses (not something the loved one said).
type Shown = PracticeLine & { coach?: boolean };
const SCORES = ['warmth', 'clarity', 'boundaries', 'calm'] as const;

/**
 * Practice a conversation: rehearse a hard talk with the loved one (played by AI) before having it for real,
 * then get a short, kind debrief. Family helpers only; private to the person practicing.
 */
export default function Rehearse() {
  const { t } = useTranslation('rehearse');
  const { state, me, mode } = useFamily();
  const ai = useAiConsent();
  const plus = usePlus();
  const params = useLocalSearchParams<{ topic?: string }>();
  const headerHeight = useHeaderHeight();
  const demo = mode === 'demo';
  const loved = recoveryMember(state);
  const lovedName = loved?.name?.split(' ')[0] || t('lovedOne');

  const [phase, setPhase] = useState<Phase>('setup');
  // What to practice comes from memory under the one-time token the screen before made (never from the link: on the web
  // the words, which can be the family's own or the AI's, would sit in the address bar and the browser's history).
  const [topic, setTopic] = useState(() => clip(takeCarried(params.topic) ?? '', 600));
  const [temperament, setTemperament] = useState<Temperament>('defensive');
  const [gender, setGender] = useState<Gender>(guessGender(loved?.relation) ?? 'male');
  const [age, setAge] = useState<Age>(guessAge(loved?.relation));
  // Spoken replies start off on the website's demo: a web page that talks unasked is a surprise.
  const [speak, setSpeak] = useState(process.env.EXPO_PUBLIC_DEMO_SITE !== '1');
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [lines, setLines] = useState<Shown[]>([]);
  const [draft, setDraft] = useState('');
  const [turnsLeft, setTurnsLeft] = useState(MAX_TURNS);
  const [busy, setBusy] = useState<string | null>(null);
  const [err, setErr] = useState<string | null>(null);
  const [upsell, setUpsell] = useState(false);
  // `crisis`: something they typed sounded like an emergency (show help, but practice can go on).
  // `ended`: the practice paused itself for safety.
  const [crisis, setCrisis] = useState(false);
  // The same help on the set-up step, when what they want to practise sounds like an emergency.
  const [topicCrisisSeen, setTopicCrisisSeen] = useState(false);
  const topicCrisis = looksLikeCrisis(topic);
  // A dismissed card comes back for a new worrying topic once the old words are gone.
  useEffect(() => {
    if (!topicCrisis) setTopicCrisisSeen(false);
  }, [topicCrisis]);
  const [ended, setEnded] = useState(false);
  const [debrief, setDebrief] = useState<PracticeDebrief | null>(null);
  const [listening, setListening] = useState(false);
  const scroller = useRef<ScrollViewInstance>(null);
  const dictated = useRef('');

  // Each spoken reply gets a number; audio that arrives after you've moved on (or left) is dropped.
  const voiceGen = useRef(0);
  const visible = useRef(true);
  const micRequest = useRef(0);
  const micActive = useRef(false);
  useEffect(() => {
    if (Platform.OS !== 'android') return;
    const sub = AppState.addEventListener('change', next => {
      if (next === 'active') return;
      micRequest.current++;
      voiceGen.current++;
      stopVoice();
      if (!micActive.current) return;
      micActive.current = false;
      setListening(false);
      try { ExpoSpeechRecognitionModule.abort(); } catch { /* already stopped */ }
    });
    return () => sub.remove();
  }, []);
  const silence = () => {
    voiceGen.current++;
    stopVoice();
  };
  // Leaving the screen (or opening crisis help on top of it) stops the voice and the microphone.
  useFocusEffect(
    useCallback(() => {
      visible.current = true;
      return () => {
        visible.current = false;
        micRequest.current++;
        micActive.current = false;
        voiceGen.current++;
        stopVoice();
        try {
          ExpoSpeechRecognitionModule.abort();
        } catch {
          /* not listening */
        }
        setListening(false);
      };
    }, []),
  );
  // Remember how this family set up the loved one last time.
  const prefsKey = `familybridge:practice:${state.familyId ?? 'demo'}`;
  useEffect(() => {
    AsyncStorage.getItem(prefsKey)
      .then((raw) => {
        const p = raw ? (JSON.parse(raw) as { gender?: Gender; age?: Age; temperament?: Temperament; speak?: boolean }) : null;
        if (p?.gender && GENDERS.includes(p.gender)) setGender(p.gender);
        if (p?.age && AGES.includes(p.age)) setAge(p.age);
        if (p?.temperament && TEMPERAMENTS.includes(p.temperament)) setTemperament(p.temperament);
        if (typeof p?.speak === 'boolean') setSpeak(p.speak);
      })
      .catch(() => {});
  }, [prefsKey]);
  useEffect(() => {
    setTimeout(() => scroller.current?.scrollToEnd({ animated: true }), 50);
  }, [lines.length]);

  // Dictation: the user can answer out loud (on-device where available); words land in the text box to review.
  useSpeechRecognitionEvent('result', (e) => {
    if (Platform.OS === 'android' && (!micActive.current || !visible.current)) return;
    const best = e.results[0]?.transcript ?? '';
    setDraft(`${dictated.current} ${best}`.trim());
    if (e.isFinal) dictated.current = `${dictated.current} ${best}`.trim();
  });
  useSpeechRecognitionEvent('end', () => { micActive.current = false; setListening(false); });
  useSpeechRecognitionEvent('error', (e) => {
    if (Platform.OS === 'android' && !micActive.current) return;
    micActive.current = false;
    setListening(false);
    if (e.error !== 'no-speech' && e.error !== 'aborted') setErr(e.error === 'not-allowed' ? t('errors.mic') : t('errors.micUnavailable'));
  });

  if (me.role === 'recovery') {
    return (
      <Screen>
        <Stack.Screen options={{ title: t('title') }} />
        <Empty icon="chatbubbles-outline" title={t('notForYou.title')} body={t('notForYou.body')} />
      </Screen>
    );
  }

  // Replies in an ElevenLabs voice for their age and gender; the phone's own voice if that isn't available.
  const say = async (text: string, id: string | null) => {
    if (!speak || !visible.current || (Platform.OS === 'android' && AppState.currentState !== 'active')) return;
    const gen = ++voiceGen.current;
    const lang = i18n.language === 'es' ? 'es' : 'en';
    if (id && id !== 'demo') {
      try {
        const { audio } = await fetchVoice(id);
        if (gen !== voiceGen.current) return;
        await playMp3(audio);
        return;
      } catch {
        /* fall back to the device voice */
      }
    }
    if (gen !== voiceGen.current) return;
    speakWithDevice(text, lang, gender, age).catch(() => {});
  };

  const ERRORS: Record<string, string> = {
    limit_plus: t('errors.limitPlus'),
    not_for_recovery: t('notForYou.body'),
    ai_consent_required: t('errors.consent'),
    turns_used: t('errors.turnsUsed'),
    too_short: t('errors.tooShort'),
    busy: t('errors.busy'),
    offline: t('errors.offline'),
  };
  // Server messages are codes; anything unexpected gets the friendly generic line (never raw text).
  const errorText = (code: string) => ERRORS[code] ?? t('errors.generic');
  // Plus ended since the screen opened, or the server knows better than this phone: the upgrade card, not an error.
  const showError = (e: unknown) => {
    const code = e instanceof Error ? e.message : '';
    if (code === 'plus_required') setUpsell(true);
    else setErr(errorText(code));
  };

  const begin = async () => {
    setErr(null);
    setUpsell(false);
    setLines([]);
    setDebrief(null);
    // What they want to practise can itself be the emergency ("he told me he wants to kill himself").
    setCrisis(looksLikeCrisis(topic));
    setEnded(false);
    setTurnsLeft(MAX_TURNS);
    AsyncStorage.setItem(prefsKey, JSON.stringify({ gender, age, temperament, speak })).catch(() => {});
    if (demo) {
      setSessionId('demo');
      setPhase('chat');
      return;
    }
    if (!state.familyId) return;
    if (!(await ai.request())) return;
    setBusy('start');
    try {
      const s = await startPractice(state.familyId, topic, temperament, gender, age);
      setSessionId(s.sessionId);
      setPhase('chat');
    } catch (e) {
      showError(e);
    } finally {
      setBusy(null);
    }
  };

  const send = async () => {
    const text = draft.trim();
    if (!text || !sessionId || busy) return;
    stopListening();
    silence();
    // A reply from before a background or navigation interruption stays text-only on Android.
    const replyGeneration = voiceGen.current;
    const canReplyAloud = () => Platform.OS !== 'android' || voiceGen.current === replyGeneration;
    setDraft('');
    dictated.current = '';
    setErr(null);
    setLines((l) => [...l, { role: 'user', text }]);
    // A worrying word shows the help card; the practice itself only pauses if the AI judges it a real emergency.
    if (looksLikeCrisis(text)) setCrisis(true);
    setBusy('reply');
    try {
      if (demo) {
        const n = lines.filter((l) => l.role === 'user').length;
        const reply = demoReply(temperament, n);
        await new Promise((r) => setTimeout(r, 700));
        setLines((l) => [...l, { role: 'partner', text: reply }]);
        setTurnsLeft((x) => x - 1);
        if (canReplyAloud()) say(reply, null);
      } else {
        const r = await sendLine(sessionId, text);
        setLines((l) => [...l, { role: 'partner', text: r.reply, coach: r.breakCharacter }]);
        setTurnsLeft(r.turnsLeft);
        if (r.breakCharacter) {
          setCrisis(true);
          setEnded(true);
        } else if (canReplyAloud()) say(r.reply, sessionId);
      }
    } catch (e) {
      showError(e);
      // Put the screen back in step with what was actually saved, and give them their words back to resend.
      const saved = await loadPractice(sessionId).catch(() => null);
      if (saved) {
        setLines(saved.lines);
        setTurnsLeft(saved.turnsLeft);
        if (saved.ended) setEnded(true);
        if (saved.lines[saved.lines.length - 2]?.text !== text) setDraft((d) => d || text);
      } else {
        setLines((l) => (l[l.length - 1]?.role === 'user' && l[l.length - 1]?.text === text ? l.slice(0, -1) : l));
        setDraft((d) => d || text);
      }
    } finally {
      setBusy(null);
    }
  };

  const finish = async () => {
    silence();
    stopListening();
    if (!sessionId) return;
    setBusy('debrief');
    setErr(null);
    try {
      setDebrief(demo ? demoDebrief() : await getDebrief(sessionId));
      setPhase('debrief');
    } catch (e) {
      showError(e);
    } finally {
      setBusy(null);
    }
  };

  const toggleMic = async () => {
    setErr(null);
    if (listening || micActive.current) return stopListening();
    const request = ++micRequest.current;
    const current = () => visible.current && request === micRequest.current &&
      (Platform.OS !== 'android' || AppState.currentState === 'active');
    try {
      const perm = await ExpoSpeechRecognitionModule.requestPermissionsAsync();
      if (!current()) return;
      if (!perm?.granted) return setErr(t('errors.mic'));
      if (!ExpoSpeechRecognitionModule.isRecognitionAvailable()) return setErr(t('errors.micUnavailable'));
      silence();
      dictated.current = draft.trim();
      micActive.current = true;
      setListening(true);
      ExpoSpeechRecognitionModule.start({
        lang: i18n.language === 'es' ? 'es-US' : 'en-US',
        interimResults: true,
        addsPunctuation: true,
        requiresOnDeviceRecognition: Platform.OS !== 'web' && ExpoSpeechRecognitionModule.supportsOnDeviceRecognition(),
      });
    } catch {
      if (!current()) return;
      micActive.current = false;
      setListening(false);
      setErr(t('errors.micUnavailable'));
    }
  };
  function stopListening() {
    micRequest.current++;
    if (!listening && !micActive.current) return;
    micActive.current = false;
    try {
      ExpoSpeechRecognitionModule.stop();
    } catch {
      /* not running */
    }
    setListening(false);
  }

  const userTurns = lines.filter((l) => l.role === 'user').length;

  // ---- Setup ----
  if (phase === 'setup') {
    return (
      <Screen>
        <Stack.Screen options={{ title: t('title') }} />
        <Intro icon="chatbubbles">{t('intro', { name: lovedName })}</Intro>
        {demo ? <Intro icon="information-circle">{t('demo')}</Intro> : null}
        {!topicCrisisSeen && topicCrisis ? <CrisisNotice onDismiss={() => setTopicCrisisSeen(true)} /> : null}
        <Field label={t('topic.label')} placeholder={t('topic.placeholder', { name: lovedName })} value={topic} onChangeText={setTopic} multiline maxLength={600} />
        <View style={{ gap: space(2) }}>
          <Label>{t('about.label', { name: lovedName })}</Label>
          <Chips options={GENDERS} value={gender} onChange={setGender} labels={Object.fromEntries(GENDERS.map((x) => [x, t(`about.gender.${x}`)]))} />
          <Chips options={AGES} value={age} onChange={setAge} labels={Object.fromEntries(AGES.map((x) => [x, t(`about.age.${x}`)]))} />
        </View>
        <View style={{ gap: space(2) }}>
          <Label>{t('temperament.label', { name: lovedName })}</Label>
          <Chips options={TEMPERAMENTS} value={temperament} onChange={setTemperament} labels={Object.fromEntries(TEMPERAMENTS.map((x) => [x, t(`temperament.${x}.name`)]))} />
          <Small>{t(`temperament.${temperament}.body`, { name: lovedName })}</Small>
        </View>
        <Row style={{ justifyContent: 'space-between' }}>
          <View style={{ flex: 1 }}>
            <Body style={{ fontWeight: '700' }}>{t('speak.title', { name: lovedName })}</Body>
            <Small>{t('speak.body')}</Small>
          </View>
          <Switch accessibilityLabel={t('speak.title', { name: lovedName })} value={speak} onValueChange={setSpeak} />
        </Row>
        {err ? <Body style={{ color: colors.coralDeep }}>{err}</Body> : null}
        {plus && !upsell ? <Button icon="play" title={busy === 'start' ? t('common:actions.oneMoment') : t('start')} disabled={!!busy} onPress={begin} /> : <PlusUpsell feature="practice" />}
        <Small style={{ textAlign: 'center' }}>{t('privacy', { name: lovedName })}</Small>
      </Screen>
    );
  }

  // ---- Debrief ----
  if (phase === 'debrief' && debrief) {
    return (
      <Screen>
        <Stack.Screen options={{ title: t('title') }} />
        <H2>{t('debrief.title')}</H2>
        <Card style={{ gap: space(3) }}>
          {SCORES.map((k) => (
            <View key={k} style={{ gap: 6 }}>
              <Row style={{ justifyContent: 'space-between' }}>
                <Body style={{ fontWeight: '700' }}>{t(`debrief.scores.${k}`)}</Body>
                <Small style={{ color: colors.ink }}>{t('debrief.outOf', { n: debrief.scores[k] })}</Small>
              </Row>
              <Progress value={debrief.scores[k] / 5} color={debrief.scores[k] >= 4 ? colors.sage : debrief.scores[k] >= 3 ? colors.bridge : colors.sunrise} height={6} />
            </View>
          ))}
        </Card>
        {debrief.wentWell.length ? (
          <Card tint={colors.sageSoft} style={{ gap: space(2) }}>
            <Label>{t('debrief.wentWell')}</Label>
            {debrief.wentWell.map((x) => (
              <Row key={x} style={{ alignItems: 'flex-start' }}>
                <Ionicons name="checkmark-circle" size={18} color={colors.sage} />
                <Body style={{ flex: 1 }}>{x}</Body>
              </Row>
            ))}
          </Card>
        ) : null}
        {debrief.workOn.length ? (
          <Card tint={colors.sunriseSoft} style={{ gap: space(2) }}>
            <Label>{t('debrief.workOn')}</Label>
            {debrief.workOn.map((x) => (
              <Row key={x} style={{ alignItems: 'flex-start' }}>
                <Ionicons name="arrow-forward-circle" size={18} color={colors.sunrise} />
                <Body style={{ flex: 1 }}>{x}</Body>
              </Row>
            ))}
          </Card>
        ) : null}
        {debrief.tryThis ? (
          <Card tint={colors.bridgeSoft} style={{ gap: space(1.5) }}>
            <Label>{t('debrief.tryThis')}</Label>
            <Body style={{ fontStyle: 'italic' }}>“{debrief.tryThis}”</Body>
          </Card>
        ) : null}
        <Button icon="refresh" title={t('again')} onPress={() => setPhase('setup')} />
        <Button kind="ghost" title={t('done')} onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))} />
      </Screen>
    );
  }

  // ---- Chat ----
  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: colors.bg }} behavior={Platform.OS === 'ios' ? 'padding' : undefined} keyboardVerticalOffset={headerHeight}>
      <Screen scroll={false}>
        <Stack.Screen options={{ title: t('chatTitle', { name: lovedName }) }} />
        <Row style={{ justifyContent: 'space-between', marginBottom: space(2) }}>
          <Small style={{ flex: 1 }}>{t(`temperament.${temperament}.name`)} · {t('turnsLeft', { count: Math.max(0, turnsLeft) })}</Small>
          <Button small kind="secondary" icon="flag" title={busy === 'debrief' ? t('common:actions.oneMoment') : t('finish')} disabled={userTurns < 2 || !!busy} onPress={finish} />
        </Row>
        <ScrollView ref={scroller} style={{ flex: 1 }} contentContainerStyle={{ gap: space(2.5), paddingBottom: space(4) }}>
          {lines.length === 0 ? <Intro icon="mic">{t(Platform.OS === 'web' ? 'youFirstTyped' : 'youFirst', { name: lovedName })}</Intro> : null}
          {lines.map((l, i) => (
            <View key={i} style={[styles.bubble, l.role === 'user' ? [styles.mine, { backgroundColor: colors.bridge }] : styles.theirs]}>
              {l.role === 'partner' ? <Text style={styles.who}>{l.coach ? t('coachLabel') : lovedName}</Text> : null}
              <Text style={[styles.text, l.role === 'user' && { color: '#fff' }]}>{l.text}</Text>
            </View>
          ))}
          {busy === 'reply' ? (
            <View style={[styles.bubble, styles.theirs]}>
              <ActivityIndicator color={colors.muted} />
            </View>
          ) : null}
          {crisis ? (
            <Card tint={colors.coralSoft} style={{ gap: space(2) }}>
              <Body style={{ fontWeight: '800' }}>{ended ? t('crisis.title') : t('crisis.tipTitle')}</Body>
              <Small style={{ color: colors.ink }}>{t('crisis.body')}</Small>
              <Button small kind="danger" icon="call" title={t('crisis.open')} onPress={() => router.push('/tools/crisis')} />
              {ended ? (
                <Button small kind="ghost" icon="refresh" title={t('again')} onPress={() => setPhase('setup')} />
              ) : (
                <Small style={{ color: colors.ink }}>{t('crisis.keepGoing')}</Small>
              )}
            </Card>
          ) : null}
          {err ? <Body style={{ color: colors.coralDeep }}>{err}</Body> : null}
        </ScrollView>
        {!ended && turnsLeft > 0 ? (
          <View style={styles.composer}>
            {Platform.OS !== 'web' ? (
              <Pressable accessibilityRole="button" accessibilityLabel={listening ? t('micStop') : t('micStart')} onPress={toggleMic} style={[styles.mic, listening && { backgroundColor: colors.coral }]}>
                <Ionicons name={listening ? 'stop' : 'mic'} size={20} color="#fff" />
              </Pressable>
            ) : null}
            <TextInput
              style={styles.input}
              placeholder={listening ? t('listening') : t('placeholder', { name: lovedName })}
              placeholderTextColor="#9AA5B1"
              value={draft}
              onChangeText={setDraft}
              multiline
              maxLength={800}
            />
            <Pressable accessibilityRole="button" accessibilityLabel={t('send')} onPress={send} disabled={!draft.trim() || !!busy} style={[styles.send, { backgroundColor: colors.bridge }, (!draft.trim() || !!busy) && { opacity: 0.4 }]}>
              <Ionicons name="arrow-up" size={20} color="#fff" />
            </Pressable>
          </View>
        ) : !ended ? (
          <Button icon="flag" title={t('finish')} onPress={finish} disabled={!!busy} />
        ) : null}
      </Screen>
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  bubble: { maxWidth: '85%', borderRadius: radius.md, paddingHorizontal: space(3.5), paddingVertical: space(2.5), gap: 2 },
  // Brand colors are applied inline (white label swaps them at runtime).
  mine: { alignSelf: 'flex-end' },
  theirs: { alignSelf: 'flex-start', backgroundColor: colors.card, borderWidth: 1, borderColor: colors.line },
  who: { fontSize: 12, fontWeight: '800', color: colors.plum },
  text: { fontSize: 16, lineHeight: 22, color: colors.ink },
  composer: { flexDirection: 'row', alignItems: 'flex-end', gap: 8, paddingTop: space(2) },
  input: { flex: 1, minHeight: 44, maxHeight: 120, borderRadius: 22, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.card, paddingHorizontal: 16, paddingTop: 12, paddingBottom: 12, fontSize: 16, color: colors.ink },
  mic: { width: 44, height: 44, borderRadius: 22, backgroundColor: colors.plum, alignItems: 'center', justifyContent: 'center' },
  send: { width: 44, height: 44, borderRadius: 22, alignItems: 'center', justifyContent: 'center' },
});
