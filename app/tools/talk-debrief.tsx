import { Ionicons } from '@expo/vector-icons';
import { Stack, router, useFocusEffect } from 'expo-router';
import { ExpoSpeechRecognitionModule, useSpeechRecognitionEvent } from 'expo-speech-recognition';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Platform, Switch, View } from 'react-native';
import { CrisisNotice } from '@/components/safety/CrisisNotice';
import { Body, Button, Card, Chips, Empty, Field, Intro, Label, Row, Screen, Small } from '@/components/ui';
import { looksLikeCrisis } from '@/lib/coach';
import { useCrisisCheck } from '@/lib/crisisCheck';
import i18n from '@/i18n';
import { dayKey } from '@/lib/dates';
import { forFamily } from '@/lib/familyGuard';
import { uid } from '@/lib/id';
import { memberRelation } from '@/lib/labels';
import { clip, limitTyped, LIMITS } from '@/lib/limits';
import { familyMembers } from '@/lib/scores';
import { armAutoSend, debriefQuestion, readTalkPlan, type TalkPlan } from '@/lib/talk';
import { useFamily } from '@/store/FamilyStore';
import { colors, space } from '@/theme';
import type { ConversationLog, LovedOneMood } from '@/types';

const CHANNELS: ConversationLog['channel'][] = ['in_person', 'phone', 'text', 'other'];
const MOODS: LovedOneMood[] = ['calm', 'receptive', 'remorseful', 'defensive', 'angry', 'intoxicated', 'withdrawn'];

/**
 * After a talk: the helper says (or types) what happened. Saved as a conversation note for Family Insights when it was
 * with the loved one, and sent to the AI Coach for one thing that worked, one to try instead and what to say next.
 * Dictation is the phone's own speech-to-text; nothing is recorded.
 */
export default function TalkDebrief() {
  const { t } = useTranslation('talk');
  const { me } = useFamily();
  // A family helper's tool (the Talk tab and the Coach's buttons never offer it to the person in recovery): opened by
  // its address, it says so, as Practice does.
  if (me.role === 'recovery') {
    return (
      <Screen>
        <Stack.Screen options={{ title: t('debrief.title') }} />
        <Empty icon="chatbubbles-outline" title={t('forHelpers.title')} body={t('forHelpers.body')} />
      </Screen>
    );
  }
  return <TalkDebriefForm />;
}

function TalkDebriefForm() {
  const { t } = useTranslation('talk');
  const { state, me, update, session } = useFamily();
  const people = familyMembers(state).filter((p) => p.id !== me.id);
  const loved = people.find((p) => p.role === 'recovery');
  const defaultWho = loved?.id ?? 'other';
  const [picked, setPicked] = useState<string>(defaultWho);
  const who = picked === 'other' || people.some((p) => p.id === picked) ? picked : defaultWho;
  const whoMember = people.find((p) => p.id === who);
  const name = whoMember?.name ?? '';
  const [channel, setChannel] = useState<ConversationLog['channel']>('in_person');
  const [mood, setMood] = useState<LovedOneMood | null>(null);
  const [help, setHelp] = useState(false);
  const [story, setStory] = useState('');
  const [plan, setPlan] = useState<TalkPlan | null>(null);
  const [saved, setSaved] = useState(false);
  const [listening, setListening] = useState(false);
  const [micError, setMicError] = useState(false);
  const [crisis, setCrisis] = useState(false);
  // The model's crisis check, after the instant word check (src/lib/crisisCheck.ts).
  const aiCrisis = useCrisisCheck();
  const before = useRef('');
  const mounted = useRef(true);
  // Dictation belongs to this screen while it's in view: another screen's microphone (Live Coaching) mustn't write here.
  const visible = useRef(true);
  const going = useRef(false);
  // Only a helper's talk with the loved one is a note for Family Insights (as in Live Coaching).
  const canLog = me.role !== 'recovery' && !!loved && who === loved.id;

  useEffect(() => {
    let live = true;
    void readTalkPlan(session?.user.id ?? 'demo', state.familyId ?? 'demo', who).then((p) => live && setPlan(p));
    return () => {
      live = false;
    };
  }, [state.familyId, who, session?.user.id]);

  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      try {
        ExpoSpeechRecognitionModule.abort();
      } catch {
        /* not running */
      }
    };
  }, []);

  useFocusEffect(
    useCallback(() => {
      visible.current = true;
      return () => {
        visible.current = false;
        try {
          ExpoSpeechRecognitionModule.abort();
        } catch {
          /* not running */
        }
        setListening(false);
      };
    }, []),
  );

  useSpeechRecognitionEvent('result', (e) => {
    if (!visible.current || !listening) return;
    const heard = e.results[0]?.transcript ?? '';
    const next = `${before.current} ${heard}`.trim();
    setStory(clip(next, LIMITS.conversationSummary));
    if (e.isFinal) before.current = clip(next, LIMITS.conversationSummary);
  });
  useSpeechRecognitionEvent('end', () => visible.current && setListening(false));
  useSpeechRecognitionEvent('error', (e) => {
    if (!visible.current) return;
    setListening(false);
    if (e.error !== 'no-speech' && e.error !== 'aborted') setMicError(true);
  });

  const speak = async () => {
    if (listening) {
      try {
        ExpoSpeechRecognitionModule.stop();
      } catch {
        /* not running */
      }
      return;
    }
    setMicError(false);
    const perm = await ExpoSpeechRecognitionModule.requestPermissionsAsync().catch(() => null);
    if (!mounted.current) return;
    if (!perm?.granted || !ExpoSpeechRecognitionModule.isRecognitionAvailable()) {
      setMicError(true);
      return;
    }
    before.current = story.trim();
    try {
      ExpoSpeechRecognitionModule.start({
        lang: i18n.language === 'es' ? 'es-US' : 'en-US',
        interimResults: true,
        continuous: true,
        addsPunctuation: true,
        requiresOnDeviceRecognition: Platform.OS !== 'web' && ExpoSpeechRecognitionModule.supportsOnDeviceRecognition(),
      });
      setListening(true);
    } catch {
      setMicError(true);
    }
  };

  const save = (coach: boolean) => {
    if (!mood || !story.trim() || going.current) return;
    if (listening) {
      try {
        ExpoSpeechRecognitionModule.stop();
      } catch {
        /* not running */
      }
    }
    const text = clip(story.trim(), LIMITS.conversationSummary);
    // A note that sounds like an emergency: help is offered as it's saved (as in Family Insights' note).
    if (looksLikeCrisis(text)) setCrisis(true);
    else aiCrisis(text, () => setCrisis(true));
    if (canLog && !saved) {
      const fid = state.familyId;
      update(forFamily(fid, (s) => ({
        ...s,
        conversations: [{ id: uid(), memberId: me.id, day: dayKey(), channel, theirMood: mood, helpMentioned: help, summary: text, source: 'manual' }, ...(s.conversations ?? [])],
      })));
      setSaved(true);
    }
    if (coach) {
      going.current = true;
      setTimeout(() => { going.current = false; }, 1500);
      const whoName = whoMember ? `${whoMember.name} (${memberRelation(whoMember, t)})` : t('live:someoneElse');
      router.dismissTo({ pathname: '/coach', params: { send: armAutoSend(debriefQuestion(t, { who: whoName, channel, mood, help, story: text }, plan)) } });
    }
  };

  return (
    <Screen>
      <Stack.Screen options={{ title: t('debrief.title') }} />
      <View style={{ gap: space(4) }}>
        <Intro icon="chatbubble-ellipses" color={colors.plum}>
          {canLog && loved ? t('debrief.intro', { name: loved.name }) : t('debrief.introOther')}
        </Intro>
        <Card style={{ gap: space(3) }}>
          <Label>{t('debrief.who')}</Label>
          <Chips options={[...people.map((p) => p.id), 'other']} value={who} onChange={setPicked} labels={{ ...Object.fromEntries(people.map((p) => [p.id, p.name])), other: t('live:someoneElse') }} />
          <Label>{t('debrief.how')}</Label>
          <Chips options={CHANNELS} value={channel} onChange={setChannel} labels={Object.fromEntries(CHANNELS.map((c) => [c, t(`insights:channels.${c}`)]))} />
          <Label>{name ? t('debrief.mood', { name }) : t('debrief.moodOther')}</Label>
          <Chips options={MOODS} value={mood} onChange={setMood} labels={Object.fromEntries(MOODS.map((m) => [m, t(`insights:moods.${m}`)]))} />
          <Row>
            <Body style={{ flex: 1 }}>{name ? t('debrief.help', { name }) : t('debrief.helpOther')}</Body>
            <Switch value={help} onValueChange={setHelp} accessibilityLabel={name ? t('debrief.help', { name }) : t('debrief.helpOther')} />
          </Row>
        </Card>
        <Card style={{ gap: space(3) }}>
          <Field
            label={t('debrief.story')}
            value={story}
            editable={!listening}
            onChangeText={(v) => setStory(limitTyped(story, v, LIMITS.conversationSummary))}
            placeholder={t('debrief.storyPlaceholder')}
            multiline
            style={{ minHeight: 140 }}
          />
          <Button kind={listening ? 'danger' : 'secondary'} icon={listening ? 'stop-circle' : 'mic'} title={listening ? t('debrief.stopSpeaking') : t('debrief.speak')} onPress={speak} />
          {listening ? (
            <Row style={{ gap: 6 }}>
              <Ionicons name="ear" size={16} color={colors.plum} />
              <Small style={{ flex: 1 }}>{t('debrief.listening')}</Small>
            </Row>
          ) : null}
          {micError ? <Small style={{ color: colors.coralDeep }}>{t('debrief.micUnavailable')}</Small> : null}
        </Card>
        {plan ? <Small>{t('debrief.usedPlan')}</Small> : null}
        {crisis ? <CrisisNotice onDismiss={() => setCrisis(false)} /> : null}
        <Button icon="sparkles" title={canLog ? t('debrief.save') : t('debrief.coachOnly')} disabled={!mood || !story.trim()} onPress={() => save(true)} />
        {canLog ? <Button kind="ghost" title={t('debrief.saveOnly')} disabled={!mood || !story.trim() || saved} onPress={() => save(false)} /> : null}
        {saved ? <Small style={{ color: colors.sageDeep }}>{t('debrief.saved')}</Small> : null}
        {loved && canLog ? <Small>{t('debrief.helpersOnly', { name: loved.name })}</Small> : null}
      </View>
    </Screen>
  );
}
