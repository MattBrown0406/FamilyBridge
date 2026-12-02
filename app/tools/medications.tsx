import { Ionicons } from '@expo/vector-icons';
import { Stack } from 'expo-router';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Switch, Text, View } from 'react-native';
import { ConfirmButton } from '@/components/ConfirmButton';
import { Avatar, Body, Button, Card, Chips, Empty, Field, H2, Intro, isPickable, Label, MemberPicker, Pill, Row, Screen, Section, Sheet, Small, TextCol } from '@/components/ui';
import { addDays, dayKey, daysBetween, fmtClock, fmtDay, parseDay } from '@/lib/dates';
import { friendlyError } from '@/lib/errors';
import { uid } from '@/lib/id';
import { MAX_REFILL_DAYS, parseRefillDays } from '@/lib/limits';
import { withNewRow } from '@/lib/newRow';
import { useNow } from '@/lib/useNow';
import { beforeMedStart, doseSlots, managesMedsFor, medAdherence, pct, visibleMeds } from '@/lib/scores';
import { useFamily } from '@/store/FamilyStore';
import { colors, radius, space } from '@/theme';
import type { Medication } from '@/types';
import { ChoicePressable } from '@/components/ChoicePressable';

const SCHEDULES = ['morning', 'evening', 'morningEvening', 'bedtime'] as const;
const SCHEDULE_TIMES: Record<(typeof SCHEDULES)[number], string[]> = { morning: ['08:00'], evening: ['18:00'], morningEvening: ['08:00', '20:00'], bedtime: ['22:00'] };

export default function Medications() {
  const { t } = useTranslation('medications');
  const { state, me, mode, member, update, save: saveEdit } = useFamily();
  const SCHEDULE_LABEL = Object.fromEntries(SCHEDULES.map((k) => [k, t(`schedules.${k}`)])) as Record<(typeof SCHEDULES)[number], string>;
  const synced = mode === 'synced';
  // Only whose meds you look after can be picked: in the demo that's your own, so a med you add stays on the list
  // with its dose ticks, share switch and Remove (one added for Jordan would vanish, or show none of them).
  const managed = state.members.filter((m) => managesMedsFor(state, me.id, synced, m.id)).map((m) => m.id);
  const [open, setOpen] = useState(false);
  const defaultWho = me.id;
  const [pickedWho, setWho] = useState(defaultWho);
  // The first render can run on demo data; once the real family loads, an id from it is no longer a choice.
  const who = isPickable(state.members, pickedWho) && managed.includes(pickedWho) ? pickedWho : defaultWho;
  const [name, setName] = useState('');
  const [dose, setDose] = useState('');
  const [purpose, setPurpose] = useState('');
  const [sched, setSched] = useState<(typeof SCHEDULES)[number]>('morning');
  const [refillIn, setRefillIn] = useState('30');
  const [refillErr, setRefillErr] = useState(false);
  const [share, setShare] = useState(true);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  // Holds off a second tap made before the re-render that disables the button.
  const inFlight = useRef(false);
  // One id across tries: a save can land and lose its answer, and trying again must not add a second row.
  const newId = useRef<string | null>(null);
  // Re-render each minute so "today" moves on at midnight while the screen stays open.
  const now = useNow();
  const today = dayKey(new Date(now));
  const meds = visibleMeds(state, me.id, synced);
  const owners = [...new Set(meds.map((m) => m.memberId))];

  const taken = (med: Medication, day: string, time: string) => state.doseLogs.some((l) => l.medId === med.id && l.day === day && l.time === time);

  // Each slot files under the day it shows: last night's (listed until 04:00) under last night, today's under the day
  // on screen. The clock is not re-read here, because the screen redraws once a minute and in the first minute
  // after midnight it still shows yesterday's slots as today's.
  const toggleDose = (med: Medication, time: string, day: string) =>
    update((s) => {
      const has = s.doseLogs.some((l) => l.medId === med.id && l.day === day && l.time === time);
      return {
        ...s,
        doseLogs: has ? s.doseLogs.filter((l) => !(l.medId === med.id && l.day === day && l.time === time)) : [...s.doseLogs, { medId: med.id, day, time, takenAt: new Date().toISOString() }],
      };
    });

  const save = () => {
    if (!name.trim() || inFlight.current) return;
    // Up to ten years out; anything else keeps what was typed and says so.
    const days = parseRefillDays(refillIn);
    if (days === null) return setRefillErr(true);
    const refill = days ? dayKey(addDays(new Date(), days)) : undefined;
    inFlight.current = true;
    setSaving(true);
    setFailed(null);
    // The sheet stays until the answer: a refused save keeps what was typed and says why.
    const id = (newId.current ??= uid());
    void saveEdit((s) => {
      const medications = withNewRow(s.medications, { id, memberId: who, name: name.trim(), dose: dose.trim(), purpose: purpose.trim(), times: SCHEDULE_TIMES[sched], refillDate: refill, shareWithFamily: share, startDay: dayKey(), startedAt: new Date().toISOString() }, { keep: ['startDay', 'startedAt'] });
      return medications === s.medications ? s : { ...s, medications };
    }).then((refused) => {
      inFlight.current = false;
      setSaving(false);
      if (refused) return setFailed(friendlyError(refused));
      setOpen(false);
      clearForm();
    });
  };

  const clearForm = () => {
    newId.current = null;
    setName('');
    setDose('');
    setPurpose('');
    setSched('morning');
    setRefillIn('30');
    setShare(true);
  };
  // Back on the list after a lost answer: it saved, so the form starts fresh and the next entry gets its own id.
  const openSheet = () => {
    if (state.medications.some((x) => x.id === newId.current)) clearForm();
    setOpen(true);
  };

  const setShareFor = (id: string, v: boolean) => update((s) => ({ ...s, medications: s.medications.map((m) => (m.id === id ? { ...m, shareWithFamily: v } : m)) }));
  // Stopped or added by mistake: gone from the list, Today and the scores; its reminders go on the next reminder sync
  // (and its dose history with it on the server).
  const removeMed = (id: string) => update((s) => ({ ...s, medications: s.medications.filter((m) => m.id !== id) }));
  const markRefilled = (id: string) => update((s) => ({ ...s, medications: s.medications.map((m) => (m.id === id ? { ...m, refillDate: dayKey(addDays(new Date(), 30)) } : m)) }));

  return (
    <Screen>
      <Stack.Screen options={{ title: t('title') }} />
      <Intro icon="medical" color={colors.plum}>
        {t('intro')}
      </Intro>
      <Button title={t('add')} icon="add" onPress={openSheet} />

      {meds.length === 0 ? <Empty icon="medical-outline" title={t('empty.title')} body={t('empty.body')} /> : null}

      {owners.map((ownerId) => {
        const owner = member(ownerId);
        // Yours to tick off and edit: your own, or a member without an account you look after (headed with their name).
        const isMine = managesMedsFor(state, me.id, synced, ownerId);
        // Your own section counts your private medications too; the family's score only counts shared ones.
        const rate = medAdherence(state, ownerId, 7, new Date(), isMine);
        return (
          <Section key={ownerId} title={ownerId === me.id ? t('mine') : t('theirs', { name: owner?.name })} action={<Pill text={t('sevenDay', { rate: pct(rate) })} color={rate !== null && rate >= 0.85 ? colors.sage : colors.sunrise} />}>
            {meds
              .filter((m) => m.memberId === ownerId)
              .map((med) => {
                const refillDays = med.refillDate ? daysBetween(new Date(), parseDay(med.refillDate)) : null;
                return (
                  <Card key={med.id} style={{ gap: space(3) }}>
                    <Row wrap style={{ justifyContent: 'space-between', alignItems: 'flex-start' }}>
                      <TextCol row>
                        <Avatar member={owner} size={30} />
                        <View style={{ flex: 1 }}>
                          <H2 style={{ fontSize: 16 }}>
                            {med.name} {med.dose}
                          </H2>
                          <Small>{med.purpose}</Small>
                        </View>
                      </TextCol>
                      {refillDays !== null ? <Pill text={refillDays <= 0 ? t('refill.now') : t('refill.inDays', { count: refillDays })} color={refillDays <= 5 ? colors.coral : colors.muted} icon="refresh" /> : null}
                    </Row>

                    <View style={{ gap: 6 }}>
                      <Label>{t('today')}</Label>
                      {/* No set times (an as-needed med, or a plan whose times couldn't be read): nothing to tick off. */}
                      {med.times.length === 0 ? <Small>{t('noTimes')}</Small> : null}
                      <Row style={{ flexWrap: 'wrap', gap: 8 }}>
                        {doseSlots(med, state.doseLogs, new Date(now)).map(({ day, time: tm, lastNight }) => {
                          const on = taken(med, day, tm);
                          const time = lastNight ? t('dose.lastNight', { time: fmtClock(tm) }) : fmtClock(tm);
                          const label = on ? t('dose.taken', { time }) : isMine ? t('dose.take', { time }) : t('dose.notYet', { time });
                          return (
                            <ChoicePressable
                              key={`${day}-${tm}`}
                              accessibilityRole="checkbox"
                              aria-checked={on} aria-disabled={!isMine}
                              accessibilityLabel={label}
                              disabled={!isMine}
                              onPress={() => toggleDose(med, tm, day)}
                              style={{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 14, paddingVertical: 9, borderRadius: radius.pill, backgroundColor: on ? colors.sageDeep : colors.bg, borderWidth: 1, borderColor: on ? colors.sageDeep : colors.line }}
                            >
                              <Ionicons name={on ? 'checkmark-circle' : 'ellipse-outline'} size={18} color={on ? '#fff' : colors.muted} />
                              <Text style={{ fontWeight: '700', color: on ? '#fff' : colors.ink }}>{label}</Text>
                            </ChoicePressable>
                          );
                        })}
                      </Row>
                    </View>

                    <View style={{ gap: 6 }}>
                      <Label>{t('last7')}</Label>
                      <Row style={{ gap: 6 }}>
                        {Array.from({ length: 7 }, (_, i) => {
                          const d = addDays(new Date(), i - 6);
                          const day = dayKey(d);
                          // With no set times there is nothing to have taken: every day stays neutral.
                          const scheduled = med.times.length > 0;
                          // On the day it was added, a time before it was added wasn't due (unless taken anyway).
                          const due = med.times.filter((tm) => !beforeMedStart(med, day, tm) || taken(med, day, tm));
                          const all = scheduled && due.every((tm) => taken(med, day, tm));
                          const some = med.times.some((tm) => taken(med, day, tm));
                          const isToday = day === today;
                          const before = (!!med.startDay && day < med.startDay) || (scheduled && !due.length);
                          // Said in words as well as colour, for screen readers.
                          const cell = before ? 'notStarted' : !scheduled ? 'noTimes' : all ? 'allTaken' : some ? 'someTaken' : isToday ? 'notYet' : 'missed';
                          return (
                            <View key={day} accessible accessibilityLabel={t(`last7Day.${cell}`, { day: fmtDay(day) })} style={{ alignItems: 'center', gap: 4, flex: 1 }}>
                              <View style={{ width: '100%', maxWidth: 36, aspectRatio: 1, borderRadius: 8, backgroundColor: before || !scheduled ? colors.bg : all ? colors.sage : some ? colors.sunrise : isToday ? colors.bg : colors.coralSoft, borderWidth: isToday ? 1.5 : 0, borderColor: colors.line }} />
                              <Small style={{ fontSize: 11 }}>{t(`dow.${d.getDay()}`)}</Small>
                            </View>
                          );
                        })}
                      </Row>
                    </View>

                    {isMine ? (
                      <Row style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
                        <Row style={{ gap: 8 }}>
                          <Switch accessibilityLabel={t('shareWithFamily')} value={med.shareWithFamily} onValueChange={(v) => setShareFor(med.id, v)} />
                          <Small style={{ color: colors.ink }}>{t('shareWithFamily')}</Small>
                        </Row>
                        {refillDays !== null && refillDays <= 5 ? <Button small kind="secondary" title={t('refill.pickedUp')} onPress={() => markRefilled(med.id)} /> : null}
                        <ConfirmButton icon="trash-outline" title={t('remove.button')} message={t('remove.confirm', { name: med.name })} onConfirm={() => removeMed(med.id)} />
                      </Row>
                    ) : null}
                  </Card>
                );
              })}
          </Section>
        );
      })}

      <Card tint={colors.sunriseSoft} style={{ flexDirection: 'row', gap: 10 }}>
        <Ionicons name="information-circle" size={18} color={colors.sunrise} />
        <Small style={{ flex: 1, color: colors.ink }}>{t('disclaimer')}</Small>
      </Card>

      <Sheet visible={open} onClose={() => { if (!saving) { setOpen(false); setFailed(null); } }} title={t('add')}>
        <Label>{t('sheet.whose')}</Label>
        <MemberPicker value={who} onChange={setWho} only={managed} />
        <Field label={t('sheet.name')} value={name} onChangeText={setName} placeholder={t('sheet.namePlaceholder')} />
        <Field label={t('sheet.dose')} value={dose} onChangeText={setDose} placeholder={t('sheet.dosePlaceholder')} />
        <Field label={t('sheet.purpose')} value={purpose} onChangeText={setPurpose} placeholder={t('sheet.purposePlaceholder')} />
        <Label>{t('sheet.schedule')}</Label>
        <Chips options={SCHEDULES} value={sched} onChange={setSched} labels={SCHEDULE_LABEL} />
        <Field
          label={t('sheet.refillIn')}
          value={refillIn}
          onChangeText={(v) => {
            setRefillIn(v);
            setRefillErr(false);
          }}
          keyboardType="number-pad"
          maxLength={String(MAX_REFILL_DAYS).length}
        />
        {refillErr ? <Small style={{ color: colors.coralDeep }}>{t('sheet.refillInvalid')}</Small> : null}
        <Row style={{ justifyContent: 'space-between' }}>
          <Body style={{ flex: 1 }}>{t('sheet.shareProgress')}</Body>
          <Switch accessibilityLabel={t('sheet.shareProgress')} value={share} onValueChange={setShare} />
        </Row>
        {failed ? <Small style={{ color: colors.coralDeep }}>{failed}</Small> : null}
        <Button title={saving ? t('common:actions.oneMoment') : t('common:actions.save')} onPress={save} disabled={saving || !name.trim()} />
      </Sheet>
    </Screen>
  );
}
