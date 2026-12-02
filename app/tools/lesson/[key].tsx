import AsyncStorage from '@react-native-async-storage/async-storage';
import { Ionicons } from '@expo/vector-icons';
import { Stack, router, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { PlusUpsell, usePlus } from '@/components/PlusUpsell';
import { useTogether } from '@/components/together/useTogether';
import { Avatar, Body, Button, Card, Empty, Field, H1, Label, Pill, Row, Screen, Small } from '@/components/ui';
import { friendlyError } from '@/lib/errors';
import { carryText } from '@/lib/talk';
import { uid } from '@/lib/id';
import { clip } from '@/lib/limits';
import { doneBy, lessonOpen, LESSONS, trackFor } from '@/lib/together';
import { useFamily } from '@/store/FamilyStore';
import { colors, space } from '@/theme';

/** One lesson: read it, try it for a week, practice the words, and talk about it at the family meeting. */
export default function Lesson() {
  const { t } = useTranslation('together');
  const { t: tp } = useTranslation('program');
  const { key } = useLocalSearchParams<{ key: string }>();
  const { state, me, member, update, save } = useFamily();
  const { lovedName, helper } = useTogether();
  const plus = usePlus();
  const track = trackFor(state.stage);
  const valid = typeof key === 'string' && LESSONS[track].includes(key);
  const f = (field: string, opts: Record<string, unknown> = {}) => tp(`tracks.${track}.lessons.${key}.${field}`, { name: lovedName, ...opts });
  const who = valid ? doneBy(state, key) : [];
  const mine = who.includes(me.id);
  // Reflections are private: they stay on this phone.
  const noteKey = `familybridge:reflect:${me.id}:${key}`;
  const [note, setNote] = useState('');
  const [added, setAdded] = useState(false);
  const [adding, setAdding] = useState(false);
  const [addFailed, setAddFailed] = useState<string | null>(null);
  // Holds off a second tap made before the re-render that disables the button.
  const inFlight = useRef(false);
  useEffect(() => {
    AsyncStorage.getItem(noteKey).then((v) => setNote(v ?? '')).catch(() => {});
  }, [noteKey]);

  // The program is for the family's helpers; the person in recovery is told who it's for, not that it's the Alignment Check.
  if (!helper) {
    return (
      <Screen>
        <Stack.Screen options={{ title: t('program.title') }} />
        <Empty icon="school" title={t('program.title')} body={me.role === 'recovery' ? t('program.forRecovery') : t('program.helpersOnly', { name: lovedName })} />
      </Screen>
    );
  }
  // A lesson from another track (an old link, or the family's stage changed since).
  if (!valid) {
    return (
      <Screen>
        <Stack.Screen options={{ title: t('program.title') }} />
        <Empty icon="school" title={t('program.title')} body={t('program.notInTrack')} />
        <Button kind="secondary" icon="school" title={t('program.seeProgram')} onPress={() => router.replace('/tools/program')} />
      </Screen>
    );
  }

  const body = tp(`tracks.${track}.lessons.${key}.body`, { returnObjects: true, name: lovedName }) as unknown;
  const paragraphs = (Array.isArray(body) ? (body as string[]) : []).map((p) => p.replace(/\{\{name\}\}/g, () => lovedName)); // as typed, even with a $ in it
  const toggleDone = () =>
    update((s) => ({
      ...s,
      progress: mine ? s.progress.filter((p) => !(p.memberId === me.id && p.lesson === key)) : [...s.progress, { memberId: me.id, lesson: key, doneAt: new Date().toISOString() }],
      programStartedAt: s.programStartedAt ?? new Date().toISOString(),
    }));
  const toAgenda = () => {
    if (inFlight.current) return;
    inFlight.current = true;
    setAdding(true);
    setAddFailed(null);
    const text = f('together');
    // The family program is for helpers: its questions ("who is the best messenger…") stay off the agenda the person
    // in recovery sees, and out of a meeting topic they would see afterwards.
    void save((s) => (s.agenda.some((a) => !a.done && a.text === text) ? s : { ...s, agenda: [...s.agenda, { id: uid(), text, addedBy: me.id, done: false, source: 'lesson', helpersOnly: true }] })).then((refused) => {
      inFlight.current = false;
      setAdding(false);
      if (refused) return setAddFailed(friendlyError(refused));
      setAdded(true);
    });
  };

  if (!lessonOpen(track, key, plus)) {
    return (
      <Screen>
        <Stack.Screen options={{ title: f('title') }} />
        <H1>{f('title')}</H1>
        <Body>{f('summary')}</Body>
        <PlusUpsell feature="program" />
      </Screen>
    );
  }

  return (
    <Screen>
      <Stack.Screen options={{ title: t('program.title') }} />
      <Label>{tp(`tracks.${track}.title`)} · {t('program.minutes', { count: Number(f('minutes')) || 5 })}</Label>
      <H1>{f('title')}</H1>
      {paragraphs.map((p, i) => (
        <Body key={i} style={{ fontSize: 16, lineHeight: 24 }}>{p}</Body>
      ))}

      <Card tint={colors.plumSoft} style={{ gap: 4 }}>
        <Label>{t('program.keyIdea')}</Label>
        <Body style={{ fontWeight: '800', color: colors.plumDeep }}>{f('keyIdea')}</Body>
      </Card>
      <Card tint={colors.sageSoft} style={{ gap: 4 }}>
        <Label>{t('program.tryThis')}</Label>
        <Body>{f('tryThis')}</Body>
      </Card>
      <Card style={{ gap: space(2) }}>
        <Label>{t('program.practice')}</Label>
        <Body style={{ fontStyle: 'italic' }}>{f('practice')}</Body>
        <Button small kind="secondary" icon="chatbubbles" title={t('program.practice')} onPress={() => router.push({ pathname: '/tools/rehearse', params: { topic: carryText(clip(f('practice'), 600)) } })} />
      </Card>
      <Card style={{ gap: space(2) }}>
        <Label>{t('program.reflect')}</Label>
        <Body>{f('reflect')}</Body>
        <Field
          placeholder={t('program.reflectPlaceholder')}
          value={note}
          onChangeText={(v) => {
            setNote(v);
            AsyncStorage.setItem(noteKey, v).catch(() => {});
          }}
          multiline
          maxLength={2000}
        />
      </Card>
      <Card tint={colors.bridgeSoft} style={{ gap: space(2) }}>
        <Label>{t('program.together')}</Label>
        <Body>{f('together')}</Body>
        {addFailed ? <Small style={{ color: colors.coralDeep }}>{addFailed}</Small> : null}
        {added ? <Pill text={t('program.added')} color={colors.sage} icon="checkmark" /> : <Button small kind="secondary" icon="people-circle" title={adding ? t('common:actions.oneMoment') : t('program.addToMeeting')} disabled={adding} onPress={toAgenda} />}
      </Card>

      <Row style={{ gap: 6 }}>
        {who.length ? (
          <>
            {who.map((id) => <Avatar key={id} member={member(id)} size={24} />)}
            <Small style={{ flex: 1 }}>{t('program.doneBy', { names: who.map((id) => member(id)?.name ?? '').join(', ') })}</Small>
          </>
        ) : (
          <Small>{t('program.nobodyYet')}</Small>
        )}
      </Row>
      {mine ? (
        <Row wrap style={{ justifyContent: 'space-between' }}>
          <Pill text={t('program.done')} color={colors.sage} icon="checkmark-circle" />
          <Button small kind="ghost" title={t('program.undo')} onPress={toggleDone} />
        </Row>
      ) : (
        <Button icon="checkmark-circle" title={t('program.markDone')} onPress={toggleDone} />
      )}
      <View style={{ flexDirection: 'row', gap: 8, alignItems: 'flex-start' }}>
        <Ionicons name="alert-circle" size={16} color={colors.coral} />
        <Small style={{ flex: 1 }}>{t('program.safety')}</Small>
      </View>
    </Screen>
  );
}
