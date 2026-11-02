import { Ionicons } from '@expo/vector-icons';
import { Stack, router } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Text, View } from 'react-native';
import { WeekSummaryCard } from '@/components/together/WeekSummaryCard';
import { useTogether } from '@/components/together/useTogether';
import { Avatar, Body, Button, Card, Field, H1, H2, Label, Pill, Progress, Row, Screen, Small } from '@/components/ui';
import { addDays, relTime } from '@/lib/dates';
import { friendlyError } from '@/lib/errors';
import { uid } from '@/lib/id';
import { clip, overLimit } from '@/lib/limits';
import { nextMeetingAfter } from '@/lib/meetingNext';
import { familyMembers } from '@/lib/scores';
import { currentPact, PACT_LINES, splitTopic } from '@/lib/together';
import { useFamily } from '@/store/FamilyStore';
import { colors, radius, space, textColor } from '@/theme';
import { ChoicePressable } from '@/components/ChoicePressable';

const STEPS = ['checkin', 'wins', 'week', 'topic', 'decide', 'thanks'] as const;
const TURN = 120;
/** A pact line holds 200 characters (as on the pact sheet); a decision on its own, 300. */
const PACT_LINE_MAX = 200;
const DECISION_MAX = 300;

/** A guided family meeting: everyone speaks, one topic, decisions written down. */
export default function MeetingRun() {
  const { t } = useTranslation('together');
  const { state, me, member, save } = useFamily();
  const { lovedName, helper, current } = useTogether();
  const people = familyMembers(state).filter((m) => !m.left && m.status !== 'pending');
  const [step, setStep] = useState(0);
  // Track who is away rather than who is here: everyone starts as here, including people who only appear
  // once the real family loads (the first render can run on demo data).
  const [away, setAway] = useState<string[]>([]);
  const here = people.filter((p) => !away.includes(p.id)).map((p) => p.id);
  const [speaker, setSpeaker] = useState(0);
  const [left, setLeft] = useState<number | null>(null);
  const split = splitTopic(current);
  const openAgenda = state.agenda.filter((a) => !a.done);
  const [topic, setTopic] = useState(split ? t(`check.q.${split.key}.text`, { name: lovedName }) : openAgenda[0]?.text ?? '');
  const [agendaId, setAgendaId] = useState<string | null>(split ? null : openAgenda[0]?.id ?? null);
  const [decisions, setDecisions] = useState<{ text: string; pact: boolean }[]>([{ text: '', pact: false }]);
  const [done, setDone] = useState(false);
  const timer = useRef<ReturnType<typeof setInterval> | null>(null);
  const pact = currentPact(state);
  // The pact's "will" list holds PACT_LINES lines: once the ticked decisions would fill it, no more can be ticked
  // (rather than some being dropped when the meeting is saved).
  const pactFull = !!pact && pact.body.will.length + decisions.filter((d) => d.pact).length >= PACT_LINES;
  const s = STEPS[step];
  const attending = people.filter((p) => here.includes(p.id));
  const weekWins = [...state.wins].filter((w) => new Date(w.at) > addDays(new Date(), -7)).sort((a, b) => b.at.localeCompare(a.at));

  useEffect(() => () => { if (timer.current) clearInterval(timer.current); }, []);
  const startTurn = () => {
    if (timer.current) clearInterval(timer.current);
    setLeft(TURN);
    timer.current = setInterval(() => setLeft((x) => (x === null || x <= 1 ? 0 : x - 1)), 1000);
  };
  const nextSpeaker = () => {
    if (timer.current) clearInterval(timer.current);
    setLeft(null);
    setSpeaker((i) => (i + 1) % Math.max(1, attending.length));
  };
  // A second tap on Finish before the saved screen shows must not save the meeting twice.
  const finished = useRef(false);
  // One id for this run's meeting: a refused save can still have inserted the meeting row (its parts go in parallel),
  // so Finish again updates that row instead of adding a second meeting.
  const meetingId = useRef<string>(uid());
  const [saving, setSaving] = useState(false);
  // Why the meeting didn't save (the run stays, with everything typed, for Finish again), and why the decisions
  // ticked for the pact didn't go in (the meeting itself saved).
  const [saveErr, setSaveErr] = useState<string | null>(null);
  const [pactErr, setPactErr] = useState<string | null>(null);
  const finish = async () => {
    if (finished.current) return;
    finished.current = true;
    setSaving(true);
    setSaveErr(null);
    const agreed = decisions.map((d) => ({ ...d, text: d.text.trim() })).filter((d) => d.text);
    const now = new Date();
    // The meeting first; the pact on its own, since its save can be refused (another helper changed it) while the
    // meeting's goes through, and the screen must say which.
    const refused = await save((st) => {
      const id = meetingId.current;
      const kept = st.familyMeetings.find((m) => m.id === id);
      const meeting = { id, heldAt: kept?.heldAt ?? now.toISOString(), topic: clip(topic.trim(), 300), decisions: agreed.map((d) => clip(d.text, 300)), attendees: here, createdBy: me.id };
      return {
        ...st,
        familyMeetings: kept ? st.familyMeetings.map((m) => (m.id === id ? meeting : m)) : [...st.familyMeetings, meeting],
        agenda: agendaId ? st.agenda.map((a) => (a.id === agendaId ? { ...a, done: true } : a)) : st.agenda,
        // Finished on (or after) the scheduled day, even a little early: the next one is a week on, same time.
        nextFamilyMeeting: nextMeetingAfter(st.nextFamilyMeeting, now),
      };
    });
    if (refused) {
      finished.current = false;
      setSaving(false);
      setSaveErr(friendlyError(refused));
      return;
    }
    // Ticked decisions are kept to a pact line's length while typing (clip is only a safety net).
    const toPact = agreed.filter((d) => d.pact).map((d) => clip(d.text, 200));
    if (toPact.length && helper) {
      const pactRefused = await save((st) => {
        const cur = currentPact(st);
        return cur ? { ...st, pacts: [{ ...cur, body: { ...cur.body, will: [...cur.body.will, ...toPact] }, version: cur.version + 1, updatedBy: me.id, updatedAt: now.toISOString() }] } : st;
      });
      if (pactRefused) setPactErr(friendlyError(pactRefused));
    }
    if (timer.current) clearInterval(timer.current);
    setSaving(false);
    setDone(true);
  };

  if (done) {
    return (
      <Screen>
        <Stack.Screen options={{ title: t('meeting.runTitle') }} />
        <View style={{ alignItems: 'center', gap: space(3), paddingVertical: space(8) }}>
          <Ionicons name="people-circle" size={64} color={colors.sage} />
          <H1>{t('meeting.saved')}</H1>
          {pactErr ? <Small style={{ color: colors.coralDeep, textAlign: 'center' }}>{t('meeting.pactNotSaved', { reason: pactErr })}</Small> : null}
          <Button title={t('meeting.scheduleNext')} icon="calendar" onPress={() => router.replace('/tools/family-meeting')} />
        </View>
      </Screen>
    );
  }

  return (
    <Screen>
      <Stack.Screen options={{ title: t('meeting.runTitle') }} />
      <View style={{ gap: 6 }}>
        <Small>{t('meeting.step', { n: step + 1, total: STEPS.length })}</Small>
        <Progress value={(step + 1) / STEPS.length} color={colors.bridge} height={6} />
      </View>
      <H1>{t(`meeting.steps.${s}.title`)}</H1>
      <Body>{t(`meeting.steps.${s}.body`, { name: lovedName })}</Body>

      {s === 'checkin' ? (
        <>
          <Label>{t('meeting.whoIsHere')}</Label>
          <Row style={{ flexWrap: 'wrap', gap: 8 }}>
            {people.map((p) => {
              const on = here.includes(p.id);
              return (
                <ChoicePressable key={p.id} accessibilityRole="checkbox" aria-checked={on} onPress={() => setAway((a) => (on ? [...a, p.id] : a.filter((x) => x !== p.id)))} style={{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingVertical: 6, paddingHorizontal: 10, borderRadius: radius.pill, borderWidth: 1, borderColor: on ? p.color : colors.line, backgroundColor: on ? `${p.color}14` : colors.card }}>
                  <Avatar member={p} size={22} />
                  <Text style={{ fontWeight: '700', color: on ? textColor(p.color) : colors.muted }}>{p.name}</Text>
                </ChoicePressable>
              );
            })}
          </Row>
          {attending.length ? (
            <Card tint={colors.bridgeSoft} style={{ alignItems: 'center', gap: space(2) }}>
              <Avatar member={attending[speaker % attending.length]} size={48} />
              <H2>{attending[speaker % attending.length]?.name}</H2>
              <Text style={{ fontSize: 36, fontWeight: '900', color: left === 0 ? colors.coralDeep : colors.bridgeDeep }} accessibilityLiveRegion="polite">
                {left === null ? '2:00' : `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`}
              </Text>
              <Small>{t('meeting.timer')}</Small>
              <Row>
                <Button small kind="secondary" icon="play" title={t('meeting.start')} onPress={startTurn} />
                <Button small kind="ghost" icon="play-skip-forward" title={t('meeting.nextPerson')} onPress={nextSpeaker} />
              </Row>
            </Card>
          ) : null}
        </>
      ) : null}

      {s === 'wins'
        ? weekWins.map((w) => (
            <Card key={w.id} tint={colors.sunriseSoft} style={{ flexDirection: 'row', gap: space(3), alignItems: 'center' }}>
              <Avatar member={member(w.memberId)} size={28} />
              <View style={{ flex: 1 }}>
                <Body>{w.text}</Body>
                <Small>{member(w.memberId)?.name} · {relTime(w.at)}</Small>
              </View>
            </Card>
          ))
        : null}

      {s === 'week' ? <WeekSummaryCard /> : null}

      {s === 'topic' ? (
        <>
          <Field label={t('meeting.topicLabel')} placeholder={t('meeting.topicPlaceholder')} value={topic} onChangeText={(v) => { setTopic(v); setAgendaId(null); }} multiline maxLength={300} />
          {openAgenda.map((a) => (
            <ChoicePressable key={a.id} accessibilityRole="radio" aria-checked={agendaId === a.id} onPress={() => { setTopic(a.text); setAgendaId(a.id); }}>
              <Card style={{ flexDirection: 'row', gap: space(3), alignItems: 'center', borderColor: agendaId === a.id ? colors.bridge : colors.line }}>
                <Ionicons name={agendaId === a.id ? 'radio-button-on' : 'radio-button-off'} size={18} color={colors.bridge} />
                <Body style={{ flex: 1 }}>{a.text}</Body>
              </Card>
            </ChoicePressable>
          ))}
        </>
      ) : null}

      {s === 'decide' ? (
        <>
          {topic ? <Pill text={topic} color={colors.bridge} icon="chatbubbles" /> : null}
          {decisions.map((d, i) => (
            <Card key={i} style={{ gap: space(2) }}>
              <Field placeholder={t('meeting.decisionPlaceholder')} value={d.text} onChangeText={(v) => setDecisions((ds) => ds.map((x, j) => (j === i ? { ...x, text: v } : x)))} multiline maxLength={pact && helper && d.pact ? PACT_LINE_MAX : DECISION_MAX} />
              {pact && helper ? (() => {
                // Longer than a pact line: it can't be ticked (rather than being cut when the meeting is saved).
                const tooLong = !d.pact && overLimit(d.text.trim(), PACT_LINE_MAX);
                const blocked = !d.pact && (pactFull || tooLong);
                return (
                <>
                  <ChoicePressable accessibilityRole="checkbox" aria-checked={d.pact} aria-disabled={blocked} disabled={blocked} onPress={() => setDecisions((ds) => ds.map((x, j) => (j === i ? { ...x, pact: !x.pact } : x)))} style={{ flexDirection: 'row', gap: 8, alignItems: 'center', opacity: blocked ? 0.5 : 1 }}>
                    <Ionicons name={d.pact ? 'checkbox' : 'square-outline'} size={20} color={colors.plum} />
                    <Small style={{ color: colors.ink, flexShrink: 1 }}>{t('meeting.addToPact')}</Small>
                  </ChoicePressable>
                  {!d.pact && pactFull ? <Small>{t('pact.full', { count: PACT_LINES })}</Small> : tooLong ? <Small>{t('meeting.pactTooLong', { max: PACT_LINE_MAX })}</Small> : null}
                </>
                );
              })() : null}
            </Card>
          ))}
          <Button small kind="ghost" icon="add" title={t('meeting.addDecision')} onPress={() => setDecisions((ds) => [...ds, { text: '', pact: false }])} />
        </>
      ) : null}

      {saveErr ? <Small style={{ color: colors.coralDeep }}>{saveErr}</Small> : null}
      <Row style={{ justifyContent: 'space-between', marginTop: space(2) }}>
        <Button small kind="ghost" icon="chevron-back" title={t('check.back')} disabled={step === 0} onPress={() => setStep((x) => x - 1)} />
        {step < STEPS.length - 1 ? (
          <Button small kind="secondary" title={t('check.next')} onPress={() => { if (timer.current) clearInterval(timer.current); setLeft(null); setStep((x) => x + 1); }} />
        ) : (
          <Button icon="checkmark" title={saving ? t('common:actions.oneMoment') : t('meeting.finish')} disabled={saving} onPress={finish} />
        )}
      </Row>
    </Screen>
  );
}
