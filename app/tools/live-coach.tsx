import { Ionicons } from '@expo/vector-icons';
import { useAiConsent } from '@/components/AiConsent';
import { callNumber } from '@/components/callNumber';
import { PlusUpsell, usePlus } from '@/components/PlusUpsell';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { Stack, router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useKeepAwake } from 'expo-keep-awake';
import { ExpoSpeechRecognitionModule, useSpeechRecognitionEvent } from 'expo-speech-recognition';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { AccessibilityInfo, ActivityIndicator, AppState, Platform, Pressable, StyleSheet, Switch, Text, View } from 'react-native';
import { Body, Button, Card, Chips, H2, Intro, Label, Row, Screen, Small } from '@/components/ui';
import { looksLikeCrisis } from '@/lib/coach';
import { clip, LIMITS } from '@/lib/limits';
import { askLive, askTestVoice, demoScript, LiveError, type LiveCue, type LiveState } from '@/lib/liveCoach';
import { FollowUp } from '@/components/live/FollowUp';
import { LiveSetupGuide } from '@/components/live/SetupGuide';
import { afterRecognizerError, canAutoResume, quietError } from '@/lib/liveListening';
import { answeringMembers, familyMembers } from '@/lib/scores';
import i18n from '@/i18n';
import { dayKey } from '@/lib/dates';
import { canSpeakCues, deliverCue, playTest, readEarbudAnswers, routeNow, saveEarbudAnswer, stopCue, withoutSpoken, type Delivered, type EarbudAnswers } from '@/lib/earCue';
import { canPlayClips, currentOutputs, onRouteLost, type Output } from '../../modules/audio-route';
import { goalText, planForLive, readTalkPlan, type TalkPlan } from '@/lib/talk';
import { forFamily } from '@/lib/familyGuard';
import { uid } from '@/lib/id';
import { memberRelation } from '@/lib/labels';
import { useFamily } from '@/store/FamilyStore';
import { colors, radius, space, textColor } from '@/theme';

const CONSENT_KEY = 'familybridge:liveConsent';
/** "Speak cues in my earbuds" (this device only). */
const EAR_KEY = 'familybridge:liveEar';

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
  const { state, session } = useFamily();
  return <LiveSession key={JSON.stringify([session?.user.id, state.familyId])} />;
}

export function LiveSession() {
  const ai = useAiConsent();
  const plus = usePlus();
  const { t } = useTranslation('live');
  const { state, me, mode, update, session } = useFamily();
  const live = mode === 'synced';
  const [phase, setPhase] = useState<'setup' | 'listening' | 'ask' | 'done'>('setup');
  const [skipSummary, setSkipSummary] = useState(false);
  const [saved, setSaved] = useState(false);
  const [logged, setLogged] = useState(false);
  // The website's demo tour can open this screen set to a phone call or a talk in person (?setting=phone).
  const params = useLocalSearchParams<{ setting?: string }>();
  const asked = (SETTINGS as readonly string[]).includes(params.setting ?? '') ? (params.setting as Setting) : null;
  const [setting, setSetting] = useState<Setting>(asked ?? 'in_person');
  useEffect(() => {
    if (asked) setSetting(asked);
  }, [asked]);
  const people = familyMembers(state).filter((m) => m.id !== me.id);
  const defaultTalkingTo = people.find((p) => p.role === 'recovery')?.id ?? 'other';
  const [pickedTalkingTo, setTalkingTo] = useState<string>(defaultTalkingTo);
  // The first render can run on demo data; once the real family loads, an id from it is no longer a choice.
  const talkingTo = pickedTalkingTo === 'other' || people.some((p) => p.id === pickedTalkingTo) ? pickedTalkingTo : defaultTalkingTo;
  const [consent, setConsent] = useState(false);
  const [consentLoaded, setConsentLoaded] = useState(false);
  const [speakCues, setSpeakCues] = useState(false);
  // A plan made in "Plan a talk" for this person in the last two days: the cues keep its goal in mind (unless dropped).
  const [plan, setPlan] = useState<TalkPlan | null>(null);
  const [useAgreements, setUseAgreements] = useState(true);
  const participants = answeringMembers(state);
  const agreed = state.boundaries.filter((b) =>
    participants.some((m) => m.id === b.ownerId) && participants.every((m) => b.agreements[m.id] === 'agree')
  );
  const [planOff, setPlanOff] = useState(false);
  const [delivery, setDelivery] = useState<Delivered | null>(null);
  // Where sound would go now, checked every few seconds on the setup step while "Speak cues" is on (earbuds go in and
  // out without telling the app), and "Test my earbuds": what it found.
  const [outputs, setOutputs] = useState<Output[]>([]);
  // Each "Test my earbuds" tap gets a number; leaving setup (Start, a new conversation, leaving the screen) moves it on,
  // so a test still loading then never plays over the conversation.
  const testNo = useRef(0);
  const lastOutputs = useRef('');
  // The saved "are these yours?" answers load after the first draw: this redraws the earbud line once they're in.
  const [, setAnswersIn] = useState(0);
  const [earTest, setEarTest] = useState<{ kind: 'unavailable' | 'none' | 'busy' | 'notMine' } | { kind: 'ask'; output: Output } | { kind: 'played'; name: string } | null>(null);
  // "Are these your earbuds?" answers for Bluetooth outputs on this device (a car or speaker looks the same to iOS).
  const answers = useRef<EarbudAnswers>({});
  // Cues spoken into the earbuds since the recognizer's last final result: the microphone hearing them isn't taken for
  // the conversation (cleared on each final result, which already had them removed).
  const spokenSince = useRef<string[]>([]);
  const [cue, setCue] = useState<LiveCue | null>(null);
  const [debrief, setDebrief] = useState<LiveCue | null>(null);
  const [busy, setBusy] = useState<'cue' | 'help' | 'debrief' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [showPause, setShowPause] = useState(false);
  const [showTranscript, setShowTranscript] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [sample, setSample] = useState(false);
  const [localCrisis, setLocalCrisis] = useState(false);
  // Where in the transcript to look for crisis words: after a dismissed alarm, only what's said from then on.
  const crisisFrom = useRef(0);
  const safetyFirst = useRef(false);

  const committed = useRef('');
  const interim = useRef('');
  const [transcript, setTranscript] = useState('');
  const listening = useRef(false);
  const sampleTimers = useRef<ReturnType<typeof setTimeout>[]>([]);
  const lastCueWords = useRef(0);
  const lastCueAt = useRef(0);
  const inFlight = useRef(false);
  const requestNo = useRef(0);
  const debriefing = useRef(false);
  // One per conversation: an answer that lands after the person started another belongs to the old one, and is dropped.
  const talkNo = useRef(0);
  const startedAt = useRef(0);
  // The family the session ran in: its debrief is saved there only (not after a move to another family).
  const sessionFamily = useRef(state.familyId);
  // The sample's timers call onText from an earlier render, so whether this is the sample lives in a ref.
  const sampleRef = useRef(false);
  // Whether the screen is still here: start() waits on the AI consent and the mic prompt, and someone can leave meanwhile.
  const mounted = useRef(true);
  // Listening stopped by itself mid-conversation (a call, an alarm, leaving the app): why, shown on the summary step,
  // where the words heard so far are still kept (on this screen only) and listening can go on.
  const [stopNote, setStopNote] = useState<string | null>(null);
  // She was listening when it stopped by itself: when that was (null: it didn't, or she has chosen since). Listening
  // starts again by itself only if the app is back in front soon after, with this screen in front (canAutoResume):
  // never hours later when she unlocks the phone, and never underneath another screen. After that, or once she has
  // tapped anything, only "Keep listening" starts it.
  const resumeOnActive = useRef<number | null>(null);
  // Whether this screen is the one in front (another screen pushed over it leaves it there, underneath).
  const focused = useRef(true);
  const android = Platform.OS === 'android';
  const startAttempt = useRef(0);
  const starting = useRef(false);
  const micVisible = () => mounted.current && focused.current && AppState.currentState === 'active';
  const recognitionAvailable = () => {
    try { return ExpoSpeechRecognitionModule.isRecognitionAvailable(); }
    catch { return false; }
  };

  useEffect(() => {
    AsyncStorage.getItem(CONSENT_KEY)
      .then((v) => setConsent(v === 'yes'))
      .catch(() => {})
      .finally(() => setConsentLoaded(true));
    if (canSpeakCues) {
      AsyncStorage.getItem(EAR_KEY).then((v) => setSpeakCues(v === 'yes')).catch(() => {});
      void readEarbudAnswers().then((a) => {
        answers.current = a;
        setAnswersIn((n) => n + 1);
      });
    }
    // Earbuds out or disconnected mid-cue: iOS moves sound to the speaker, so speaking stops at once.
    return onRouteLost(() => stopCue());
  }, []);

  // A new cue: shown, and spoken into earbuds (or felt as a tap) when the person turned that on.
  const speakRef = useRef(speakCues);
  speakRef.current = speakCues;
  const showCue = useCallback((next: LiveCue, whole = false) => {
    if (safetyFirst.current && next.state !== 'crisis') return;
    setCue(next);
    if (!listening.current) return;
    const talk = talkNo.current;
    const stillWanted = () => listening.current && talkNo.current === talk && mounted.current;
    void deliverCue(next, { speak: speakRef.current, coachOnly: true, language: i18n.language === 'es' ? 'es' : 'en', whole, answers: answers.current, stillWanted }).then((d) => {
      if (talkNo.current !== talk) return;
      setDelivery(d);
      if (d.spoken) spokenSince.current = [...spokenSince.current, d.spoken].slice(-20);
    });
  }, []);

  useEffect(() => {
    let on = true;
    void readTalkPlan(session?.user.id ?? 'demo', state.familyId ?? 'demo', talkingTo).then((p) => on && setPlan(p));
    return () => {
      on = false;
    };
  }, [state.familyId, talkingTo, session?.user.id]);
  const planText = plan && !planOff ? planForLive(t, plan) : undefined;

  const talkingToMember = talkingTo === 'other' ? undefined : people.find((p) => p.id === talkingTo);
  const talkingToName = talkingTo === 'other' ? t('someoneElse') : talkingToMember ? memberRelation(talkingToMember, t) : '';
  const fullText = () => `${committed.current} ${interim.current}`.trim();
  const wordCount = (s: string) => (s ? s.split(/\s+/).length : 0);

  const request = useCallback(
    async (kind: 'cue' | 'help' | 'debrief') => {
      const text = fullText();
      // One summary at a time: a double tap on "Yes" or "Try again" would ask (and count) twice.
      if (!text || (kind === 'cue' && inFlight.current) || (kind === 'debrief' && debriefing.current)) return false;
      if (kind === 'debrief') debriefing.current = true;
      // The latest request owns the "working" state: a cue still on its way when the summary is asked for must not
      // switch the summary's spinner off when it lands.
      const mine = ++requestNo.current;
      const talk = talkNo.current;
      inFlight.current = true;
      setBusy(kind);
      setError(null);
      try {
        // The coach's voice comes with the cue only when it would be spoken now: earbuds on and private.
        const voice = !android && kind === 'cue' && canSpeakCues && speakRef.current && canPlayClips() && routeNow(answers.current).state === 'private';
        if (state.familyId !== sessionFamily.current) throw new LiveError('generic');
        const r = await askLive(kind, text, setting, talkingToName, sessionFamily.current, planText, voice, useAgreements);
        if (talkNo.current !== talk) return false;
        if (kind === 'debrief') setDebrief(r);
        else if (requestNo.current === mine) showCue(r, kind === 'help');
        lastCueWords.current = wordCount(text);
        return true;
      } catch (e) {
        if (requestNo.current !== mine || talkNo.current !== talk) return false;
        const code = e instanceof LiveError ? e.code : 'generic';
        setError(code === 'plus_required' && e instanceof Error ? e.message : t(`errors.${code}`));
        return false;
      } finally {
        // After a failure too, so a server problem isn't retried on every word (and doesn't use up the daily limit).
        // Not for an earlier conversation's request: it must not hold back the new one's first cue.
        if (talkNo.current === talk) lastCueAt.current = Date.now();
        if (kind === 'debrief' && talkNo.current === talk) debriefing.current = false;
        if (requestNo.current === mine) {
          inFlight.current = false;
          setBusy(null);
        }
      }
    },
    [setting, talkingToName, t, state.familyId, showCue, planText, useAgreements],
  );

  const onText = useCallback(() => {
    const text = fullText();
    setTranscript(text);
    if (!safetyFirst.current && looksLikeCrisis(text.slice(crisisFrom.current))) {
      safetyFirst.current = true;
      stopCue();
      setCue(null);
      setShowPause(false);
      setLocalCrisis(true);
    }
    // Not after the conversation ended: the last words (the recognizer's final result comes after Stop) are kept for
    // the summary, and no more cues are asked for (or counted).
    if (!live || sampleRef.current || !listening.current) return;
    const newWords = wordCount(text) - lastCueWords.current;
    if (newWords >= WORDS_PER_CUE && Date.now() - lastCueAt.current >= MIN_GAP_MS) request('cue');
  }, [live, request]);

  // Speech recognition events (native + web).
  useSpeechRecognitionEvent('result', (e) => {
    if (android && (!micVisible() || sampleRef.current || !listening.current)) return;
    const heard = e.results[0]?.transcript ?? '';
    const best = withoutSpoken(heard, spokenSince.current);
    if (e.isFinal) spokenSince.current = [];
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
    if (listening.current && !sampleRef.current && (!android || micVisible())) startRecognizer();
  });
  useSpeechRecognitionEvent('error', (e) => {
    if (quietError(e.error)) return;
    // Not this screen's listening (the conversation already ended, or it is the sample): nothing here to stop.
    if (!listening.current || sampleRef.current) return;
    const next = afterRecognizerError(e.error, !!fullText());
    const msg = android && next.reason === 'micBusy' ? t('android.micBusy')
      : android && next.reason === 'permission' ? t('android.permission') : t(`errors.${next.reason}`);
    // A real error: stop listening (the 'end' event would otherwise restart the mic in a loop).
    listening.current = false;
    stopCue();
    if (next.phase === 'setup') {
      // Nothing was heard yet: back to the start, with why.
      setPhase('setup');
      setError(msg);
      return;
    }
    // Words were heard (a call rang, an alarm, the app left for a moment): they stay, on this screen only, so the
    // summary can still be asked for, and listening can go on from where it stopped.
    // Only with this screen in front: stopped underneath another screen, nothing starts by itself later, whenever she
    // comes back to this one ("Keep listening" is still there).
    if (android) resumeOnActive.current = null;
    else resumeOnActive.current = next.resume && focused.current ? Date.now() : null;
    setStopNote(msg);
    setSaved(false);
    setLogged(false);
    setPhase('ask');
  });

  const startRecognizer = () => {
    try {
      ExpoSpeechRecognitionModule.start({
        lang: i18n.language === 'es' ? 'es-US' : 'en-US',
        interimResults: true,
        continuous: true,
        addsPunctuation: true,
        requiresOnDeviceRecognition: Platform.OS !== 'web' && ExpoSpeechRecognitionModule.supportsOnDeviceRecognition(),
        iosCategory: { category: 'playAndRecord', categoryOptions: ['defaultToSpeaker', 'allowBluetoothA2DP'], mode: 'measurement' },
      });
    } catch {
      listening.current = false;
      if (fullText()) {
        setStopNote(t('errors.unavailable'));
        setPhase('ask');
      } else {
        setError(t('errors.unavailable'));
        setPhase('setup');
      }
    }
  };

  const reset = () => {
    // A new conversation: a cue or summary still on its way from the last one is dropped when it lands.
    newTalk();
    testNo.current += 1;
    setEarTest(null);
    sampleTimers.current.forEach(clearTimeout);
    sampleTimers.current = [];
    committed.current = '';
    interim.current = '';
    lastCueWords.current = 0;
    lastCueAt.current = 0;
    setTranscript('');
    setCue(null);
    setDebrief(null);
    setError(null);
    setLocalCrisis(false);
    setDelivery(null);
    setEarTest(null);
    spokenSince.current = [];
    crisisFrom.current = 0;
    safetyFirst.current = false;
    setElapsed(0);
    startedAt.current = Date.now();
    setSkipSummary(false);
    setShowPause(false);
    sessionFamily.current = state.familyId;
    resumeOnActive.current = null;
    setStopNote(null);
  };

  // After listening stopped by itself: go on with the same conversation (its words so far are kept).
  const keepListening = () => {
    resumeOnActive.current = null;
    if (listening.current || sampleRef.current || !mounted.current) return;
    if (android && !micVisible()) return;
    if (!recognitionAvailable()) {
      setStopNote(t('errors.unavailable'));
      return;
    }
    // Words that weren't final yet when it stopped are kept: the recognizer starts its next result from nothing.
    committed.current = fullText();
    interim.current = '';
    setStopNote(null);
    setError(null);
    listening.current = true;
    setPhase('listening');
    startRecognizer();
  };
  // The app (on the web: the tab) is back in front soon after an interruption while she was listening: listening starts
  // again by itself. One chance only: back too late, or with another screen in front, nothing starts by itself any more
  // and the "Keep listening" button is what is left.
  // A backgrounded Android activity or covered screen must not restart the
  // microphone. Preserve the words heard so far for an explicit resume.
  const pauseAndroid = useCallback(() => {
    if (Platform.OS !== 'android') return;
    startAttempt.current++;
    starting.current = false;
    resumeOnActive.current = null;
    if (!listening.current || sampleRef.current) return;
    listening.current = false;
    try { ExpoSpeechRecognitionModule.abort(); } catch { /* already stopped */ }
    if (!mounted.current) return;
    setStopNote(t('errors.interrupted'));
    setPhase('ask');
  }, [t]);
  const pauseRef = useRef(pauseAndroid);
  pauseRef.current = pauseAndroid;
  const keepRef = useRef(keepListening);
  keepRef.current = keepListening;
  useEffect(() => {
    const sub = AppState.addEventListener('change', (s) => {
      if (s !== 'active') { pauseRef.current(); return; }
      if (resumeOnActive.current === null) return;
      const may = canAutoResume(resumeOnActive.current, Date.now(), focused.current);
      resumeOnActive.current = null;
      if (may) keepRef.current();
    });
    return () => sub.remove();
  }, []);
  // Another screen in front of this one (a notification opened, Crisis & Safety): nothing starts by itself underneath
  // it, nor when she comes back to this screen later. Cleared on the way back too: the microphone stays on underneath,
  // so an interruption can arrive after this screen was covered.
  useFocusEffect(useCallback(() => {
    focused.current = true;
    resumeOnActive.current = null;
    return () => {
      focused.current = false;
      pauseRef.current();
      resumeOnActive.current = null;
    };
  }, []));

  const start = async () => {
    if (!consent || starting.current || listening.current || (android && !micVisible())) return;
    const attempt = ++startAttempt.current;
    starting.current = true;
    reset();
    stopCue();
    setSample(false);
    sampleRef.current = false;
    const current = () => mounted.current && startAttempt.current === attempt && (!android || micVisible());
    try {
      if (live && !(await ai.request())) return;
      if (!current()) return;
      const perm = await ExpoSpeechRecognitionModule.requestPermissionsAsync().catch(() => null);
      if (!current()) return;
      if (!perm?.granted) {
        setError(t(android ? 'android.permission' : 'errors.permission'));
        return;
      }
      if (!recognitionAvailable()) {
        setError(t('errors.unavailable'));
        return;
      }
      listening.current = true;
      setPhase('listening');
      startRecognizer();
    } catch {
      if (current()) setError(t('errors.unavailable'));
    } finally {
      if (attempt === startAttempt.current) starting.current = false;
    }
  };

  // Offline demo: play a scripted conversation with sample cues.
  const startSample = () => {
    startAttempt.current++;
    starting.current = false;
    reset();
    setSample(true);
    sampleRef.current = true;
    setPhase('listening');
    listening.current = true;
    sampleTimers.current = demoScript(setting).map((step, i) =>
      setTimeout(() => {
        if (!listening.current) return;
        committed.current = `${committed.current} ${step.line}`.trim();
        onText();
        if (step.cue) showCue(step.cue);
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
    stopCue();
    clearSample();
    try {
      ExpoSpeechRecognitionModule.stop();
    } catch {
      /* not running */
    }
    resumeOnActive.current = null;
    setStopNote(null);
    setSaved(false);
    setLogged(false);
    setPhase('ask');
  };

  // "Help me say something". With nothing heard yet there are no words to go on: it says so instead of doing nothing.
  const help = () => {
    if (!live || sample) return showCue({ state: 'tense', cue: t(`sampleHelps.${setting}`) }, true);
    if (!fullText()) return setError(t('helpNothingHeard'));
    void request('help');
  };

  const clearWords = () => {
    committed.current = '';
    interim.current = '';
    setTranscript('');
  };

  const wantSummary = async () => {
    resumeOnActive.current = null;
    setStopNote(null);
    setPhase('done');
    if (sample) setDebrief({ state: 'calm', cue: t(`sampleDebriefs.${setting}`) });
    // A summary that didn't come (no signal as the call ended) can be asked for again: the words are kept until it
    // does, or until the person starts over or leaves.
    else if (live && fullText()) {
      const talk = talkNo.current;
      const got = await request('debrief');
      // Started another conversation meanwhile: its words are not this one's to clear.
      if (!got || talkNo.current !== talk) return;
    }
    // The conversation text isn't needed once the summary exists.
    clearWords();
  };

  const retrySummary = async () => {
    const talk = talkNo.current;
    if ((await request('debrief')) && talkNo.current === talk) clearWords();
  };

  // Starting over: whatever is still on its way belongs to the conversation before.
  const newTalk = () => {
    talkNo.current++;
    requestNo.current++;
    debriefing.current = false;
    inFlight.current = false;
    setBusy(null);
    setError(null);
  };

  const noSummary = () => {
    resumeOnActive.current = null;
    testNo.current += 1;
    setEarTest(null);
    setStopNote(null);
    newTalk();
    clearWords();
    setDebrief(null);
    setPhase('setup');
  };

  // A conversation with the loved one becomes a note for Family Insights (the helper chooses).
  const lovedId = people.find((p) => p.role === 'recovery')?.id;
  const canLog = me.role !== 'recovery' && !!lovedId && talkingTo === lovedId;
  const logToInsights = () => {
    if (!debrief) return;
    const mood = debrief.state === 'calm' ? 'calm' : debrief.state === 'tense' ? 'defensive' : 'angry';
    update(forFamily(sessionFamily.current, (s) => ({
      ...s,
      conversations: [{ id: uid(), memberId: me.id, day: dayKey(), channel: setting === 'phone' ? 'phone' : 'in_person', theirMood: mood, helpMentioned: false, summary: clip(debrief.cue, LIMITS.conversationSummary), source: 'live_coach' }, ...(s.conversations ?? [])],
    })));
    setLogged(true);
  };

  const saveToCoach = () => {
    if (!debrief) return;
    const now = new Date().toISOString();
    update(forFamily(sessionFamily.current, (s) => ({
      ...s,
      coach: [
        ...s.coach,
        { id: uid(), from: 'me', text: t('savedPrompt', { who: talkingToName }), at: now },
        { id: uid(), from: 'coach', text: debrief.cue, at: now },
      ],
    })));
    setSaved(true);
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
      testNo.current += 1;
      resumeOnActive.current = null;
      stopCue();
      sampleTimers.current.forEach(clearTimeout);
      try {
        ExpoSpeechRecognitionModule.abort();
      } catch {
        /* not running */
      }
    };
  }, []);

  useEffect(() => {
    if (phase !== 'setup' || !canSpeakCues || !speakCues) return;
    // A new list only when it changed (no redraw every two seconds for nothing).
    const look = () => {
      const now = currentOutputs();
      const key = JSON.stringify(now);
      if (key === lastOutputs.current) return;
      lastOutputs.current = key;
      setOutputs(now);
      // Earbuds changed: an earlier test's result no longer describes them (a test under way finishes on its own).
      setEarTest((e) => (e?.kind === 'busy' ? e : null));
    };
    look();
    const id = setInterval(look, 2000);
    return () => clearInterval(id);
  }, [phase, speakCues]);
  const earRoute = routeNow(answers.current, outputs);
  const earName = outputs.map((o) => o.name).filter(Boolean).join(', ');

  // "Test my earbuds": a line spoken where cues would go, only in the verified coach voice.
  // Never out loud: the same check as a cue (wired headphones, or Bluetooth confirmed as the person's own earbuds).
  const testEarbuds = async () => {
    if (!canSpeakCues || android) return;
    const my = ++testNo.current;
    const outs = currentOutputs();
    lastOutputs.current = JSON.stringify(outs);
    setOutputs(outs);
    const route = routeNow(answers.current, outs);
    if (route.state === 'ask') return setEarTest({ kind: 'ask', output: route.output });
    if (route.state !== 'private') return say({ kind: 'none' });
    setEarTest({ kind: 'busy' });
    // Still this test, on this screen, before listening, with cues on: else nothing plays over the conversation.
    const current = () => mounted.current && !listening.current && testNo.current === my && speakRef.current;
    const audio = live && plus && canPlayClips() ? await askTestVoice() : null;
    if (!current()) {
      if (mounted.current && testNo.current === my) setEarTest(null);
      return;
    }
    // The earbuds may have come out while the clip was on its way (checked again after the iPhone voice is found).
    const stillPrivate = () => current() && routeNow(answers.current, currentOutputs()).state === 'private';
    if (!stillPrivate()) return say({ kind: 'none' });
    const how = await playTest(t('ear.testLine'), i18n.language === 'es' ? 'es' : 'en', audio, stillPrivate, true);
    if (!mounted.current || testNo.current !== my) return;
    if (how === 'unavailable') return say({ kind: 'unavailable' });
    if (how === 'skipped') return setEarTest(current() ? { kind: 'none' } : null);
    say({ kind: 'played', name: currentOutputs().map((o) => o.name).filter(Boolean).join(', ') });
  };
  // A test's result, also read out by VoiceOver (it appears without the focus moving).
  const say = (r: { kind: 'none' | 'unavailable' } | { kind: 'played'; name: string } | { kind: 'notMine' }) => {
    setEarTest(r);
    AccessibilityInfo.announceForAccessibility(r.kind === 'played' ? t('ear.testPlayed', { name: r.name }) : r.kind === 'unavailable' ? t('ear.unavailable') : r.kind === 'none' ? t('ear.testNone') : t('ear.testNotMine'));
  };
  const answerTest = (output: Output, mine: boolean) => {
    answers.current = { ...answers.current, [output.uid]: mine };
    void saveEarbudAnswer(answers.current, output.uid, mine);
    if (mine) void testEarbuds();
    else say({ kind: 'notMine' });
  };

  const shown = cue;
  const mmss = `${Math.floor(elapsed / 60)}:${String(elapsed % 60).padStart(2, '0')}`;

  return (
    <Screen>
      <Stack.Screen options={{ title: t('title') }} />
      {/* Not for the sample: nothing is listening, and a browser frame (the website's demo) refuses the wake lock. */}
      {phase === 'listening' && !sample ? <KeepAwake /> : null}

      {phase === 'setup' ? (
        <View style={{ gap: space(4) }}>
          <Intro icon="ear" color={colors.plum}>
            {t('intro')}
          </Intro>
          <LiveSetupGuide setting={setting} earbuds={canSpeakCues} />
        {android && live ? <Small>{t('android.visual')}</Small> : null}
          <Card style={{ gap: space(3) }}>
            <Label>{t('whereLabel')}</Label>
            <Chips options={SETTINGS} value={setting} onChange={setSetting} labels={{ phone: t('setting.phone'), in_person: t('setting.in_person') }} />
            <Small style={{ color: colors.ink }}>{setting === 'phone' ? t(android ? 'android.phone' : 'settingHelp.phone') : t('settingHelp.in_person')}</Small>
            <Label>{t('whoLabel')}</Label>
            <Chips
              options={[...people.map((p) => p.id), 'other']}
              value={talkingTo}
              onChange={setTalkingTo}
              labels={{ ...Object.fromEntries(people.map((p) => [p.id, p.name])), other: t('someoneElse') }}
            />
            {live && (
              <View style={{ gap: space(2) }}>
                <Row>
                  <Body style={{ flex: 1, fontWeight: '700' }}>{t('useAgreements')}</Body>
                  <Switch accessibilityLabel={t('useAgreements')} value={useAgreements} onValueChange={setUseAgreements} />
                </Row>
                {useAgreements && <>
                  <Small>{t('agreementsHint')}</Small>
                  {agreed.length ? agreed.map((b) => (
                    <Small key={b.id} style={{ color: colors.ink }}>{b.ifText} → {b.thenText}</Small>
                  )) : <Small>{t('noneAgreed')}</Small>}
                </>}
              </View>
            )}
            {plan ? (
              <Row style={{ gap: space(2), flexWrap: 'wrap' }}>
                <Ionicons name="map" size={16} color={planOff ? colors.muted : colors.plum} />
                <Small style={{ flex: 1, color: planOff ? colors.muted : colors.ink, textDecorationLine: planOff ? 'line-through' : 'none' }}>{t('talk:live.usingPlan', { goal: goalText(t, plan) })}</Small>
                <Button small kind="ghost" title={planOff ? t('talk:live.usePlan') : t('talk:live.dropPlan')} onPress={() => setPlanOff(!planOff)} />
              </Row>
            ) : null}
            {canSpeakCues ? (
              <Row style={{ justifyContent: 'space-between', gap: space(2) }}>
                <View style={{ flex: 1, gap: 2 }}>
                  <Body style={{ fontWeight: '700' }}>{t('ear.label')}</Body>
                  <Small>{t('ear.hint')}</Small>
                </View>
                <Switch
                  accessibilityLabel={t('ear.label')}
                  value={speakCues}
                  onValueChange={(v) => {
                    setSpeakCues(v);
                    testNo.current += 1;
                    setEarTest(null);
                    if (!v) stopCue();
                    AsyncStorage.setItem(EAR_KEY, v ? 'yes' : 'no').catch(() => {});
                  }}
                />
              </Row>
            ) : null}
            {canSpeakCues && speakCues ? (
              <View style={{ gap: space(2) }}>
                <Row style={{ alignItems: 'flex-start', gap: space(2) }}>
                  <Ionicons name={earRoute.state === 'private' ? 'checkmark-circle' : earRoute.state === 'ask' ? 'help-circle' : 'alert-circle'} size={18} color={earRoute.state === 'private' ? colors.sage : colors.sunrise} />
                  <Small style={{ flex: 1, color: colors.ink }}>
                    {earRoute.state === 'private' ? t('ear.statusReady', { name: earName }) : earRoute.state === 'ask' ? t('ear.statusAsk', { name: earRoute.output.name }) : t('ear.statusNone')}
                  </Small>
                </Row>
                <Button small kind="secondary" icon="headset" title={earTest?.kind === 'busy' ? t('ear.testing') : t('ear.test')} disabled={earTest?.kind === 'busy'} onPress={() => void testEarbuds()} />
                {earTest?.kind === 'ask' ? (
                  <View style={{ gap: space(2) }}>
                    <Small style={{ color: colors.ink }}>{t('ear.askBody', { name: earTest.output.name })}</Small>
                    <Row style={{ gap: space(2) }}>
                      <Button small icon="headset" title={t('ear.yesMine')} onPress={() => answerTest(earTest.output, true)} />
                      <Button small kind="ghost" title={t('ear.notMine')} onPress={() => answerTest(earTest.output, false)} />
                    </Row>
                  </View>
                ) : earTest?.kind === 'played' ? (
                  <Small style={{ color: colors.ink }}>{t('ear.testPlayed', { name: earTest.name })}</Small>
                ) : earTest?.kind === 'unavailable' ? (
                  <Small style={{ color: colors.coralDeep }}>{t('ear.unavailable')}</Small>
                ) : earTest?.kind === 'none' ? (
                  <Small style={{ color: colors.coralDeep }}>{t('ear.testNone')}</Small>
                ) : earTest?.kind === 'notMine' ? (
                  <Small style={{ color: colors.coralDeep }}>{t('ear.testNotMine')}</Small>
                ) : null}
              </View>
            ) : null}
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

          {/* Words in the transcript can be a false alarm ("I can't go on"), so this sits above the coaching, not in its place. */}
          {localCrisis ? (
            <View style={[styles.cueCard, { backgroundColor: textColor(STATE_COLOR.crisis) }]}>
              <Row style={{ gap: 8 }}>
                <Ionicons name={STATE_ICON.crisis} size={20} color="#fff" />
                <Text style={styles.stateLabel}>{t('state.crisis')}</Text>
              </Row>
              <Text style={styles.cueText}>{t('crisisCue')}</Text>
            </View>
          ) : null}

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
          {canSpeakCues && speakCues && delivery?.how === 'ask' && delivery.output ? (
            <Card tint={colors.sunriseSoft} style={{ gap: space(2) }}>
              <Small style={{ color: colors.ink }}>{t('ear.askBody', { name: delivery.output.name })}</Small>
              <Row style={{ gap: 8, flexWrap: 'wrap' }}>
                <Button small icon="headset" title={t('ear.yesMine')} onPress={() => { const uid = delivery.output!.uid; answers.current = { ...answers.current, [uid]: true }; void saveEarbudAnswer(answers.current, uid, true); setDelivery({ how: 'shown' }); }} />
                <Button small kind="ghost" title={t('ear.notMine')} onPress={() => { const uid = delivery.output!.uid; answers.current = { ...answers.current, [uid]: false }; void saveEarbudAnswer(answers.current, uid, false); setDelivery({ how: 'tapped' }); }} />
              </Row>
            </Card>
          ) : canSpeakCues && speakCues && delivery?.how === 'unavailable' ? (
            <Small style={{ color: colors.coralDeep }}>{t('ear.unavailable')}</Small>
          ) : canSpeakCues && speakCues && (delivery?.how === 'spoke' || delivery?.how === 'tapped') ? (
            <Row style={{ gap: 6 }}>
              <Ionicons name={delivery.how === 'tapped' ? 'phone-portrait-outline' : 'headset'} size={16} color={delivery.how === 'tapped' ? colors.coralDeep : colors.muted} />
              <Small style={{ flex: 1, color: delivery.how === 'tapped' ? colors.coralDeep : colors.muted }}>{t(delivery.how === 'tapped' ? 'ear.noEarbuds' : 'ear.on')}</Small>
            </Row>
          ) : null}

          {localCrisis || shown?.state === 'crisis' ? (
            <Row style={{ gap: 8, flexWrap: 'wrap' }}>
              <Button kind="danger" icon="call" title="911" onPress={() => callNumber('911')} />
              <Button kind="danger" icon="chatbubble-ellipses" title="988" onPress={() => callNumber('988')} />
              <Button kind="ghost" title={t('openSos')} onPress={() => router.push('/tools/crisis')} />
              {localCrisis ? <Button kind="ghost" title={t('crisisDismiss')} onPress={() => { crisisFrom.current = fullText().length; safetyFirst.current = false; setLocalCrisis(false); }} /> : null}
            </Row>
          ) : null}

          <Pressable accessibilityRole="button" onPress={help} disabled={busy === 'help'} style={({ pressed }) => [styles.helpBtn, { opacity: pressed || busy === 'help' ? 0.7 : 1 }]}>
            {busy === 'help' ? <ActivityIndicator color={colors.plum} /> : <Ionicons name="hand-left" size={22} color={colors.plum} />}
            <Text style={styles.helpText}>{t('help')}</Text>
          </Pressable>

          {error ? <Small style={{ color: colors.coralDeep }}>{error}</Small> : null}

          {!localCrisis && shown?.state !== 'crisis' && (
            <>
              <Button kind="secondary" icon="time" title={showPause ? t('hidePause') : t('pause')} onPress={() => setShowPause(!showPause)} />
              {showPause && <Card style={{ gap: space(2) }}>
                <Body>{t('pauseWords')}</Body>
                <Small>{t('pauseHint')}</Small>
              </Card>}
            </>
          )}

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
          {/* Listening stopped by itself (a call, an alarm, leaving the app): why, and a way to go on. */}
          {stopNote ? (
            <Card tint={colors.sunriseSoft} style={{ gap: space(2) }}>
              <Row style={{ alignItems: 'flex-start' }}>
                <Ionicons name="mic-off" size={20} color={colors.sunrise} />
                <View style={{ flex: 1, gap: 4 }}>
                  <Body style={{ fontWeight: '800' }}>{t('stopped.title')}</Body>
                  <Small style={{ color: colors.ink }}>{stopNote}</Small>
                  <Small style={{ color: colors.ink }}>{t('stopped.hint')}</Small>
                </View>
              </Row>
              <Button icon="mic" title={t('stopped.keep')} onPress={keepListening} />
            </Card>
          ) : null}
          <Card tint={colors.plumSoft} style={{ gap: space(3), alignItems: 'center', paddingVertical: space(6) }}>
            <Ionicons name="sparkles" size={30} color={colors.plum} />
            <H2 style={{ textAlign: 'center' }}>{t('askTitle')}</H2>
            <Small style={{ textAlign: 'center', color: colors.ink }}>{t('askBody')}</Small>
            <Button icon="checkmark-circle" title={t('askYes')} onPress={wantSummary} style={{ alignSelf: 'stretch' }} />
            {live && !sample && state.familyId && (
              <Button kind="secondary" title={t('follow.skip')} onPress={() => {
                noSummary();
                setSkipSummary(true);
                setPhase('done');
              }} />
            )}
            <Button kind="ghost" title={t('askNo')} onPress={noSummary} />
          </Card>
          <Small>{t('privacy')}</Small>
        </View>
      ) : null}

      {phase === 'done' ? (
        <View style={{ gap: space(3) }}>
          {!skipSummary && <H2>{t('debriefTitle')}</H2>}
          {skipSummary ? null : busy === 'debrief' ? (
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
          {!debrief && busy !== 'debrief' && error && transcript ? <Button kind="secondary" icon="refresh" title={t('common:actions.tryAgain')} onPress={retrySummary} /> : null}
          {debrief && !sample ? (
            <Button kind={saved ? 'success' : 'secondary'} icon={saved ? 'checkmark' : 'bookmark'} title={saved ? t('savedDone') : t('saveToCoach')} disabled={saved} onPress={saveToCoach} />
          ) : null}
          {canLog && debrief && !sample ? <Button kind={logged ? 'success' : 'secondary'} icon={logged ? 'checkmark' : 'sparkles'} title={logged ? t('loggedDone') : t('logToInsights')} disabled={logged} onPress={logToInsights} /> : null}
          {debrief && <Small>{t('privacySummary')}</Small>}
          {live && !sample && state.familyId && busy !== 'debrief' && (
            <FollowUp key={debrief ? 'summary' : 'no-summary'} familyId={state.familyId} summary={debrief?.cue} useAgreements={useAgreements} />
          )}
          <Button icon="refresh" title={t('again')} onPress={() => { newTalk(); clearWords(); setDebrief(null); testNo.current += 1; setEarTest(null); setPhase('setup'); }} />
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
