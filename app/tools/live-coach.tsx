import { Ionicons } from '@expo/vector-icons';
import { useAiConsent } from '@/components/AiConsent';
import { callNumber } from '@/components/callNumber';
import { PlusUpsell, usePlus } from '@/components/PlusUpsell';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Stack, router } from 'expo-router';
import { useKeepAwake } from 'expo-keep-awake';
import { ExpoSpeechRecognitionModule, useSpeechRecognitionEvent } from 'expo-speech-recognition';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { Body, Button, Card, Chips, H2, Intro, Label, Row, Screen, Small } from '@/components/ui';
import { looksLikeCrisis } from '@/lib/coach';
import { clip, LIMITS } from '@/lib/limits';
import { askLive, demoScript, LiveError, type LiveCue, type LiveState } from '@/lib/liveCoach';
import { familyMembers } from '@/lib/scores';
import i18n from '@/i18n';
import { dayKey } from '@/lib/dates';
import { friendlyError } from '@/lib/errors';
import { forFamily } from '@/lib/familyGuard';
import { uid } from '@/lib/id';
import { memberRelation } from '@/lib/labels';
import { useFamily } from '@/store/FamilyStore';
import { colors, radius, space, textColor } from '@/theme';

const CONSENT_KEY = 'familybridge:liveConsent';
const SETTINGS = ['phone', 'in_person'] as const;
type Setting = (typeof SETTINGS)[number];
const STATE_COLOR: Record<LiveState, string> = { calm: colors.sage, tense: colors.sunrise, escalating: colors.coral, crisis: '#B42318' };
const STATE_ICON: Record<LiveState, React.ComponentProps<typeof Ionicons>['name']> = { calm: 'leaf', tense: 'pulse', escalating: 'warning', crisis: 'alert-circle' };
/** Ask for a new cue after this many new words, but not more often than every 15s. */
const WORDS_PER_CUE = 18;
const MIN_GAP_MS = 15000;

function KeepAwake() {
  useKeepAwake();
  return null;
}

export default function LiveCoach() {
  const ai = useAiConsent();
  const plus = usePlus();
  const { t } = useTranslation('live');
  const { state, me, mode, save } = useFamily();
  const live = mode === 'synced';
  const [phase, setPhase] = useState<'setup' | 'listening' | 'ask' | 'done'>('setup');
  const [saved, setSaved] = useState(false);
  const [logged, setLogged] = useState(false);
  // Saving the summary to Coach or Insights waits for the store; a refusal says why and the button stays.
  const [writing, setWriting] = useState<'coach' | 'log' | null>(null);
  const writingNow = useRef(false);
  // One id for this summary's Insights note: a refused save can still have inserted it, so a retry adds no second one.
  const logId = useRef<string>(uid());
  const [writeErr, setWriteErr] = useState<string | null>(null);
  const [setting, setSetting] = useState<Setting>('in_person');
  const people = familyMembers(state).filter((m) => m.id !== me.id);
  const defaultTalkingTo = people.find((p) => p.role === 'recovery')?.id ?? 'other';
  const [pickedTalkingTo, setTalkingTo] = useState<string>(defaultTalkingTo);
  // The first render can run on demo data; once the real family loads, an id from it is no longer a choice.
  const talkingTo = pickedTalkingTo === 'other' || people.some((p) => p.id === pickedTalkingTo) ? pickedTalkingTo : defaultTalkingTo;
  const [consent, setConsent] = useState(false);
  const [consentLoaded, setConsentLoaded] = useState(false);
  const [cue, setCue] = useState<LiveCue | null>(null);
  const [debrief, setDebrief] = useState<LiveCue | null>(null);
  const [busy, setBusy] = useState<'cue' | 'help' | 'debrief' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showTranscript, setShowTranscript] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [sample, setSample] = useState(false);
  const [localCrisis, setLocalCrisis] = useState(false);

  const committed = useRef('');
  const interim = useRef('');
  const [transcript, setTranscript] = useState('');
  const listening = useRef(false);
  const sampleTimers = useRef<ReturnType<typeof setTimeout>[]>([]);
  const lastCueWords = useRef(0);
  const lastCueAt = useRef(0);
  const notInFamily = useRef(false);
  const inFlight = useRef(false);
  const startedAt = useRef(0);
  // The family the session ran in: its debrief is saved there only (not after a move to another family).
  const sessionFamily = useRef(state.familyId);
  // The sample's timers call onText from an earlier render, so whether this is the sample lives in a ref.
  const sampleRef = useRef(false);
  // Whether the screen is still here: start() waits on the AI consent and the mic prompt, and someone can leave meanwhile.
  const mounted = useRef(true);

  useEffect(() => {
    AsyncStorage.getItem(CONSENT_KEY)
      .then((v) => setConsent(v === 'yes'))
      .catch(() => {})
      .finally(() => setConsentLoaded(true));
  }, []);

  const talkingToMember = talkingTo === 'other' ? undefined : people.find((p) => p.id === talkingTo);
  const talkingToName = talkingTo === 'other' ? t('someoneElse') : talkingToMember ? memberRelation(talkingToMember, t) : '';
  const fullText = () => `${committed.current} ${interim.current}`.trim();
  const wordCount = (s: string) => (s ? s.split(/\s+/).length : 0);

  const request = useCallback(
    async (kind: 'cue' | 'help' | 'debrief') => {
      const text = fullText();
      if (!text || (kind === 'cue' && inFlight.current) || notInFamily.current) return;
      inFlight.current = true;
      setBusy(kind);
      setError(null);
      try {
        // Only this family's practice guidance goes into the prompt; with no family there is nothing to ask for.
        const fid = sessionFamily.current;
        if (!fid) throw new LiveError('offline');
        const r = await askLive(fid, kind, text, setting, talkingToName);
        if (kind === 'debrief') setDebrief(r);
        else setCue(r);
        lastCueWords.current = wordCount(text);
      } catch (e) {
        const code = e instanceof LiveError ? e.code : 'generic';
        // No longer in this family: say so, and ask nothing more in this session (every ask would be refused).
        if (code === 'not_in_family') notInFamily.current = true;
        setError(code === 'plus_required' && e instanceof Error ? e.message : code === 'not_in_family' ? t('common:errors.notInFamily') : t(`errors.${code}`));
      } finally {
        // After a failure too, so a server problem isn't retried on every word (and doesn't use up the daily limit).
        lastCueAt.current = Date.now();
        inFlight.current = false;
        setBusy(null);
      }
    },
    [setting, talkingToName, t],
  );

  const onText = useCallback(() => {
    const text = fullText();
    setTranscript(text);
    if (looksLikeCrisis(text)) setLocalCrisis(true);
    if (!live || sampleRef.current) return;
    const newWords = wordCount(text) - lastCueWords.current;
    if (newWords >= WORDS_PER_CUE && Date.now() - lastCueAt.current >= MIN_GAP_MS) request('cue');
  }, [live, request]);

  // Speech recognition events (native + web).
  useSpeechRecognitionEvent('result', (e) => {
    const best = e.results[0]?.transcript ?? '';
    if (e.isFinal) {
      committed.current = `${committed.current} ${best}`.trim();
      interim.current = '';
    } else {
      interim.current = best;
    }
    onText();
  });
  useSpeechRecognitionEvent('end', () => {
    // iOS/Android can end a recognition task after a pause; keep listening until the user taps Stop.
    if (listening.current) startRecognizer();
  });
  useSpeechRecognitionEvent('error', (e) => {
    if (e.error === 'no-speech' || e.error === 'aborted') return;
    const msg = e.error === 'not-allowed' ? t('errors.permission') : e.error === 'audio-capture' || e.error === 'busy' ? t('errors.micBusy') : t('errors.unavailable');
    // A real error: stop listening (the 'end' event would otherwise restart the mic in a loop) and go back.
    listening.current = false;
    setPhase('setup');
    setError(msg);
  });

  const startRecognizer = () => {
    try {
      ExpoSpeechRecognitionModule.start({
        lang: i18n.language === 'es' ? 'es-US' : 'en-US',
        interimResults: true,
        continuous: true,
        addsPunctuation: true,
        requiresOnDeviceRecognition: Platform.OS !== 'web' && ExpoSpeechRecognitionModule.supportsOnDeviceRecognition(),
        iosCategory: { category: 'playAndRecord', categoryOptions: ['defaultToSpeaker', 'allowBluetooth'], mode: 'measurement' },
      });
    } catch {
      setError(t('errors.unavailable'));
    }
  };

  const reset = () => {
    sampleTimers.current.forEach(clearTimeout);
    sampleTimers.current = [];
    committed.current = '';
    interim.current = '';
    lastCueWords.current = 0;
    lastCueAt.current = 0;
    notInFamily.current = false;
    setTranscript('');
    setCue(null);
    setDebrief(null);
    setError(null);
    setLocalCrisis(false);
    setElapsed(0);
    startedAt.current = Date.now();
    sessionFamily.current = state.familyId;
  };

  const start = async () => {
    reset();
    setSample(false);
    sampleRef.current = false;
    if (!consent) return;
    if (live && !(await ai.request())) return;
    if (!mounted.current) return;
    const perm = await ExpoSpeechRecognitionModule.requestPermissionsAsync().catch(() => null);
    // Left while the mic prompt was open (the web keeps the page): don't start a microphone no screen can stop.
    if (!mounted.current) return;
    if (!perm?.granted) {
      setError(t('errors.permission'));
      return;
    }
    if (!ExpoSpeechRecognitionModule.isRecognitionAvailable()) {
      setError(t('errors.unavailable'));
      return;
    }
    listening.current = true;
    setPhase('listening');
    startRecognizer();
  };

  // Offline demo: play a scripted conversation with sample cues.
  const startSample = () => {
    reset();
    setSample(true);
    sampleRef.current = true;
    setPhase('listening');
    listening.current = true;
    sampleTimers.current = demoScript().map((step, i) =>
      setTimeout(() => {
        if (!listening.current) return;
        committed.current = `${committed.current} ${step.line}`.trim();
        onText();
        if (step.cue) setCue(step.cue);
      }, 1800 * (i + 1)),
    );
  };
  const clearSample = () => {
    sampleTimers.current.forEach(clearTimeout);
    sampleTimers.current = [];
  };

  // Ending: stop listening, then ask whether they want a coaching summary.
  const stop = () => {
    listening.current = false;
    clearSample();
    try {
      ExpoSpeechRecognitionModule.stop();
    } catch {
      /* not running */
    }
    setSaved(false);
    setLogged(false);
    setWriteErr(null);
    logId.current = uid();
    setPhase('ask');
  };

  const clearWords = () => {
    committed.current = '';
    interim.current = '';
    setTranscript('');
  };

  const wantSummary = async () => {
    setPhase('done');
    if (sample) setDebrief({ state: 'calm', cue: t('sampleDebrief') });
    else if (live && fullText()) await request('debrief');
    // The conversation text isn't needed once the summary exists.
    clearWords();
  };

  const noSummary = () => {
    clearWords();
    setDebrief(null);
    setPhase('setup');
  };

  // A conversation with the loved one becomes a note for Family Insights (the helper chooses).
  const lovedId = people.find((p) => p.role === 'recovery')?.id;
  const canLog = me.role !== 'recovery' && !!lovedId && talkingTo === lovedId;
  const write = async (which: 'coach' | 'log', fn: Parameters<typeof save>[0]) => {
    if (writingNow.current) return false;
    writingNow.current = true;
    setWriting(which);
    setWriteErr(null);
    const refused = await save(fn);
    writingNow.current = false;
    setWriting(null);
    if (refused) setWriteErr(friendlyError(refused));
    return !refused;
  };
  const logToInsights = async () => {
    if (!debrief) return;
    const mood = debrief.state === 'calm' ? 'calm' : debrief.state === 'tense' ? 'defensive' : 'angry';
    const id = logId.current;
    const ok = await write('log', forFamily(sessionFamily.current, (s) => (s.conversations ?? []).some((c) => c.id === id) ? s : ({
      ...s,
      conversations: [{ id, memberId: me.id, day: dayKey(), channel: setting === 'phone' ? 'phone' : 'in_person', theirMood: mood, helpMentioned: false, summary: clip(debrief.cue, LIMITS.conversationSummary), source: 'live_coach' }, ...(s.conversations ?? [])],
    })));
    if (ok) setLogged(true);
  };

  const saveToCoach = async () => {
    if (!debrief) return;
    const now = new Date().toISOString();
    const ok = await write('coach', forFamily(sessionFamily.current, (s) => ({
      ...s,
      coach: [
        ...s.coach,
        { id: uid(), from: 'me', text: t('savedPrompt', { who: talkingToName }), at: now },
        { id: uid(), from: 'coach', text: debrief.cue, at: now },
      ],
    })));
    if (ok) setSaved(true);
  };

  useEffect(() => {
    if (phase !== 'listening') return;
    const id = setInterval(() => setElapsed(Math.floor((Date.now() - startedAt.current) / 1000)), 1000);
    return () => clearInterval(id);
  }, [phase]);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      listening.current = false;
      sampleTimers.current.forEach(clearTimeout);
      try {
        ExpoSpeechRecognitionModule.abort();
      } catch {
        /* not running */
      }
    };
  }, []);

  const shown = localCrisis ? { state: 'crisis' as LiveState, cue: t('crisisCue') } : cue;
  const mmss = `${Math.floor(elapsed / 60)}:${String(elapsed % 60).padStart(2, '0')}`;

  return (
    <Screen>
      <Stack.Screen options={{ title: t('title') }} />
      {phase === 'listening' ? <KeepAwake /> : null}

      {phase === 'setup' ? (
        <View style={{ gap: space(4) }}>
          <Intro icon="ear" color={colors.plum}>
            {t('intro')}
          </Intro>
          <Card style={{ gap: space(3) }}>
            <Label>{t('whereLabel')}</Label>
            <Chips options={SETTINGS} value={setting} onChange={setSetting} labels={{ phone: t('setting.phone'), in_person: t('setting.in_person') }} />
            <Small style={{ color: colors.ink }}>{setting === 'phone' ? t('settingHelp.phone') : t('settingHelp.in_person')}</Small>
            <Label>{t('whoLabel')}</Label>
            <Chips
              options={[...people.map((p) => p.id), 'other']}
              value={talkingTo}
              onChange={setTalkingTo}
              labels={{ ...Object.fromEntries(people.map((p) => [p.id, p.name])), other: t('someoneElse') }}
            />
          </Card>

          {consentLoaded && !consent ? (
            <Card tint={colors.sunriseSoft} style={{ gap: space(2) }}>
              <Row style={{ alignItems: 'flex-start' }}>
                <Ionicons name="information-circle" size={20} color={colors.sunrise} />
                <View style={{ flex: 1, gap: 4 }}>
                  <Body style={{ fontWeight: '800' }}>{t('consent.title')}</Body>
                  <Small style={{ color: colors.ink }}>{t('consent.body')}</Small>
                </View>
              </Row>
              <Button
                small
                kind="secondary"
                icon="checkmark-circle"
                title={t('consent.agree')}
                onPress={() => {
                  setConsent(true);
                  AsyncStorage.setItem(CONSENT_KEY, 'yes').catch(() => {});
                }}
              />
            </Card>
          ) : null}

          {live && !plus ? (
            <View style={{ gap: space(2) }}>
              <PlusUpsell feature="live" />
              <Button kind="secondary" icon="play" title={t('trySample')} onPress={startSample} />
            </View>
          ) : live ? (
            <Button icon="mic" title={t('start')} disabled={!consent} onPress={start} />
          ) : (
            <Card style={{ gap: space(2) }}>
              <Small style={{ color: colors.ink }}>{t('demoNote')}</Small>
              <Button icon="play" title={t('trySample')} onPress={startSample} />
            </Card>
          )}
          {error ? <Small style={{ color: colors.coralDeep }}>{error}</Small> : null}
          <Small>{t('privacy')}</Small>
        </View>
      ) : null}

      {phase === 'listening' ? (
        <View style={{ gap: space(3) }}>
          <Row style={{ justifyContent: 'space-between' }}>
            <Row style={{ gap: 8 }}>
              <View style={styles.dot} />
              <Text style={styles.listening}>{sample ? t('sampleRunning') : t('listening')}</Text>
            </Row>
            <Text style={styles.timer}>{mmss}</Text>
          </Row>

          {/* The deep variant of the state's color, so the white words on it are AA readable. */}
          <View style={[styles.cueCard, { backgroundColor: shown ? textColor(STATE_COLOR[shown.state]) : colors.bridgeDeep }]}>
            <Row style={{ gap: 8 }}>
              <Ionicons name={shown ? STATE_ICON[shown.state] : 'ear'} size={20} color="#fff" />
              <Text style={styles.stateLabel}>{shown ? t(`state.${shown.state}`) : t('state.waiting')}</Text>
              {busy === 'cue' ? <ActivityIndicator color="#fff" size="small" /> : null}
            </Row>
            <Text style={styles.cueText}>{shown ? shown.cue : t('waitingCue')}</Text>
            {sample && cue ? <Text style={styles.sampleTag}>{t('sampleTag')}</Text> : null}
          </View>

          {shown?.state === 'crisis' ? (
            <Row style={{ gap: 8, flexWrap: 'wrap' }}>
              <Button kind="danger" icon="call" title="911" onPress={() => callNumber('911')} />
              <Button kind="danger" icon="chatbubble-ellipses" title="988" onPress={() => callNumber('988')} />
              <Button kind="ghost" title={t('openSos')} onPress={() => router.push('/tools/crisis')} />
            </Row>
          ) : null}

          <Pressable accessibilityRole="button" onPress={() => (live && !sample ? request('help') : setCue({ state: 'tense', cue: t('sampleHelp') }))} disabled={busy === 'help'} style={({ pressed }) => [styles.helpBtn, { opacity: pressed || busy === 'help' ? 0.7 : 1 }]}>
            {busy === 'help' ? <ActivityIndicator color={colors.plum} /> : <Ionicons name="hand-left" size={22} color={colors.plum} />}
            <Text style={styles.helpText}>{t('help')}</Text>
          </Pressable>

          {error ? <Small style={{ color: colors.coralDeep }}>{error}</Small> : null}

          <Pressable accessibilityRole="button" aria-expanded={showTranscript} onPress={() => setShowTranscript(!showTranscript)}>
            <Small style={{ color: colors.bridge, fontWeight: '700' }}>{showTranscript ? t('hideTranscript') : t('showTranscript')}</Small>
          </Pressable>
          {showTranscript ? (
            <Card>
              <Small style={{ color: colors.ink }}>{transcript || t('nothingYet')}</Small>
            </Card>
          ) : null}

          <Button kind="secondary" icon="stop-circle" title={t('stop')} onPress={stop} />
        </View>
      ) : null}

      {phase === 'ask' ? (
        <View style={{ gap: space(4) }}>
          <Card tint={colors.plumSoft} style={{ gap: space(3), alignItems: 'center', paddingVertical: space(6) }}>
            <Ionicons name="sparkles" size={30} color={colors.plum} />
            <H2 style={{ textAlign: 'center' }}>{t('askTitle')}</H2>
            <Small style={{ textAlign: 'center', color: colors.ink }}>{t('askBody')}</Small>
            <Button icon="checkmark-circle" title={t('askYes')} onPress={wantSummary} style={{ alignSelf: 'stretch' }} />
            <Button kind="ghost" title={t('askNo')} onPress={noSummary} />
          </Card>
          <Small>{t('privacy')}</Small>
        </View>
      ) : null}

      {phase === 'done' ? (
        <View style={{ gap: space(3) }}>
          <H2>{t('debriefTitle')}</H2>
          {busy === 'debrief' ? (
            <Row>
              <ActivityIndicator color={colors.bridge} />
              <Small>{t('debriefLoading')}</Small>
            </Row>
          ) : debrief ? (
            <Card tint={colors.sageSoft} style={{ gap: space(2) }}>
              <Body style={{ lineHeight: 23 }}>{debrief.cue}</Body>
              {sample ? <Small>{t('sampleTag')}</Small> : null}
            </Card>
          ) : (
            <Small>{error ?? t('noDebrief')}</Small>
          )}
          {debrief && !sample ? (
            <Button kind={saved ? 'success' : 'secondary'} icon={saved ? 'checkmark' : 'bookmark'} title={saved ? t('savedDone') : writing === 'coach' ? t('common:actions.oneMoment') : t('saveToCoach')} disabled={saved || !!writing} onPress={saveToCoach} />
          ) : null}
          {canLog ? <Button kind={logged ? 'success' : 'secondary'} icon={logged ? 'checkmark' : 'sparkles'} title={logged ? t('loggedDone') : writing === 'log' ? t('common:actions.oneMoment') : t('logToInsights')} disabled={logged || !!writing} onPress={logToInsights} /> : null}
          {writeErr ? <Small style={{ color: colors.coralDeep }}>{writeErr}</Small> : null}
          <Small>{t('privacySummary')}</Small>
          <Button icon="refresh" title={t('again')} onPress={() => { setDebrief(null); setPhase('setup'); }} />
          <Button kind="ghost" title={t('common:actions.done')} onPress={() => (router.canGoBack() ? router.back() : router.replace('/'))} />
        </View>
      ) : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  dot: { width: 10, height: 10, borderRadius: 5, backgroundColor: colors.coral },
  listening: { fontWeight: '800', color: colors.ink },
  timer: { fontVariant: ['tabular-nums'], color: colors.muted, fontWeight: '700' },
  cueCard: { borderRadius: radius.lg, padding: space(5), gap: space(3), minHeight: 180, justifyContent: 'center' },
  stateLabel: { color: '#fff', fontWeight: '800', letterSpacing: 0.8, textTransform: 'uppercase', fontSize: 13, flex: 1 },
  cueText: { color: '#fff', fontSize: 22, fontWeight: '800', lineHeight: 30 },
  sampleTag: { color: 'rgba(255,255,255,0.9)', fontSize: 12, fontWeight: '700' },
  helpBtn: { flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10, backgroundColor: colors.plumSoft, borderRadius: radius.lg, paddingVertical: space(5) },
  helpText: { fontSize: 18, fontWeight: '800', color: colors.plum },
});
