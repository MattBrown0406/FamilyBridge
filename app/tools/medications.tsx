import { Ionicons } from '@expo/vector-icons';
import { Stack } from 'expo-router';
import { useState } from 'react';
import { Pressable, Switch, Text, View } from 'react-native';
import { Avatar, Body, Button, Card, Chips, Empty, Field, H2, Intro, Label, MemberPicker, Pill, Row, Screen, Section, Sheet, Small } from '@/components/ui';
import { addDays, dayKey, daysBetween, fmtClock, parseDay } from '@/lib/dates';
import { uid } from '@/lib/id';
import { medAdherence, pct, recoveryMember, visibleMeds } from '@/lib/scores';
import { useFamily } from '@/store/FamilyStore';
import { colors, radius, space } from '@/theme';
import type { Medication } from '@/types';

const SCHEDULES = ['Morning', 'Evening', 'Morning + evening', 'Bedtime'] as const;
const SCHEDULE_TIMES: Record<(typeof SCHEDULES)[number], string[]> = { Morning: ['08:00'], Evening: ['18:00'], 'Morning + evening': ['08:00', '20:00'], Bedtime: ['22:00'] };
const DOW = ['S', 'M', 'T', 'W', 'T', 'F', 'S'];

export default function Medications() {
  const { state, me, mode, member, update } = useFamily();
  const managed = mode === 'synced' ? state.members.filter((m) => m.id === me.id || !m.userId).map((m) => m.id) : undefined;
  const [open, setOpen] = useState(false);
  const [who, setWho] = useState(me.role === 'recovery' || mode === 'synced' ? me.id : recoveryMember(state)?.id ?? me.id);
  const [name, setName] = useState('');
  const [dose, setDose] = useState('');
  const [purpose, setPurpose] = useState('');
  const [sched, setSched] = useState<(typeof SCHEDULES)[number]>('Morning');
  const [refillIn, setRefillIn] = useState('30');
  const [share, setShare] = useState(true);
  const today = dayKey();
  const meds = visibleMeds(state, me.id);
  const owners = [...new Set(meds.map((m) => m.memberId))];

  const taken = (med: Medication, day: string, time: string) => state.doseLogs.some((l) => l.medId === med.id && l.day === day && l.time === time);

  const toggleDose = (med: Medication, time: string) =>
    update((s) => {
      const has = s.doseLogs.some((l) => l.medId === med.id && l.day === today && l.time === time);
      return {
        ...s,
        doseLogs: has ? s.doseLogs.filter((l) => !(l.medId === med.id && l.day === today && l.time === time)) : [...s.doseLogs, { medId: med.id, day: today, time, takenAt: new Date().toISOString() }],
      };
    });

  const save = () => {
    if (!name.trim()) return;
    const refill = Number(refillIn) > 0 ? dayKey(addDays(new Date(), Number(refillIn))) : undefined;
    update((s) => ({ ...s, medications: [...s.medications, { id: uid(), memberId: who, name: name.trim(), dose: dose.trim(), purpose: purpose.trim(), times: SCHEDULE_TIMES[sched], refillDate: refill, shareWithFamily: share }] }));
    setOpen(false);
    setName('');
    setDose('');
    setPurpose('');
  };

  const setShareFor = (id: string, v: boolean) => update((s) => ({ ...s, medications: s.medications.map((m) => (m.id === id ? { ...m, shareWithFamily: v } : m)) }));
  const markRefilled = (id: string) => update((s) => ({ ...s, medications: s.medications.map((m) => (m.id === id ? { ...m, refillDate: dayKey(addDays(new Date(), 30)) } : m)) }));

  return (
    <Screen>
      <Stack.Screen options={{ title: 'Medications' }} />
      <Intro icon="medical" color={colors.plum}>
        Psychiatric meds only work when they're taken consistently — and stopping suddenly can raise relapse risk. Check off each dose; family sees progress only if you choose to share.
      </Intro>
      <Button title="Add medication" icon="add" onPress={() => setOpen(true)} />

      {meds.length === 0 ? <Empty icon="medical-outline" title="No medications yet" body="Add prescriptions to track doses and refills." /> : null}

      {owners.map((ownerId) => {
        const owner = member(ownerId);
        const rate = medAdherence(state, ownerId);
        const isMine = ownerId === me.id || (mode === 'synced' && !member(ownerId)?.userId);
        return (
          <Section key={ownerId} title={isMine ? 'My medications' : `${owner?.name}'s medications`} action={<Pill text={`7-day: ${pct(rate)}`} color={rate !== null && rate >= 0.85 ? colors.sage : colors.sunrise} />}>
            {meds
              .filter((m) => m.memberId === ownerId)
              .map((med) => {
                const refillDays = med.refillDate ? daysBetween(new Date(), parseDay(med.refillDate)) : null;
                return (
                  <Card key={med.id} style={{ gap: space(3) }}>
                    <Row style={{ justifyContent: 'space-between', alignItems: 'flex-start' }}>
                      <Row style={{ flex: 1 }}>
                        <Avatar member={owner} size={30} />
                        <View style={{ flex: 1 }}>
                          <H2 style={{ fontSize: 16 }}>
                            {med.name} {med.dose}
                          </H2>
                          <Small>{med.purpose}</Small>
                        </View>
                      </Row>
                      {refillDays !== null ? <Pill text={refillDays <= 0 ? 'Refill now' : `Refill in ${refillDays}d`} color={refillDays <= 5 ? colors.coral : colors.muted} icon="refresh" /> : null}
                    </Row>

                    <View style={{ gap: 6 }}>
                      <Label>Today</Label>
                      <Row style={{ flexWrap: 'wrap', gap: 8 }}>
                        {med.times.map((t) => {
                          const on = taken(med, today, t);
                          return (
                            <Pressable
                              key={t}
                              disabled={!isMine}
                              onPress={() => toggleDose(med, t)}
                              style={{ flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 14, paddingVertical: 9, borderRadius: radius.pill, backgroundColor: on ? colors.sage : colors.bg, borderWidth: 1, borderColor: on ? colors.sage : colors.line }}
                            >
                              <Ionicons name={on ? 'checkmark-circle' : 'ellipse-outline'} size={18} color={on ? '#fff' : colors.muted} />
                              <Text style={{ fontWeight: '700', color: on ? '#fff' : colors.ink }}>{on ? `Taken · ${fmtClock(t)}` : isMine ? `Take ${fmtClock(t)} dose` : `${fmtClock(t)} · not yet`}</Text>
                            </Pressable>
                          );
                        })}
                      </Row>
                    </View>

                    <View style={{ gap: 6 }}>
                      <Label>Last 7 days</Label>
                      <Row style={{ gap: 6 }}>
                        {Array.from({ length: 7 }, (_, i) => {
                          const d = addDays(new Date(), i - 6);
                          const day = dayKey(d);
                          const all = med.times.every((t) => taken(med, day, t));
                          const some = med.times.some((t) => taken(med, day, t));
                          const isToday = day === today;
                          return (
                            <View key={day} style={{ alignItems: 'center', gap: 4, flex: 1 }}>
                              <View style={{ width: '100%', maxWidth: 36, aspectRatio: 1, borderRadius: 8, backgroundColor: all ? colors.sage : some ? colors.sunrise : isToday ? colors.bg : colors.coralSoft, borderWidth: isToday ? 1.5 : 0, borderColor: colors.line }} />
                              <Small style={{ fontSize: 11 }}>{DOW[d.getDay()]}</Small>
                            </View>
                          );
                        })}
                      </Row>
                    </View>

                    {isMine ? (
                      <Row style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
                        <Row style={{ gap: 8 }}>
                          <Switch value={med.shareWithFamily} onValueChange={(v) => setShareFor(med.id, v)} />
                          <Small style={{ color: colors.ink }}>Share with family</Small>
                        </Row>
                        {refillDays !== null && refillDays <= 5 ? <Button small kind="secondary" title="Picked up refill" onPress={() => markRefilled(med.id)} /> : null}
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
        <Small style={{ flex: 1, color: colors.ink }}>Never start, stop or change a dose without talking to the prescriber. Missed a dose? Ask the pharmacist what to do rather than doubling up.</Small>
      </Card>

      <Sheet visible={open} onClose={() => setOpen(false)} title="Add medication">
        <Label>Whose medication?</Label>
        <MemberPicker value={who} onChange={setWho} only={managed} />
        <Field label="Medication" value={name} onChangeText={setName} placeholder="e.g. Sertraline" />
        <Field label="Dose" value={dose} onChangeText={setDose} placeholder="e.g. 50 mg" />
        <Field label="What it's for (optional)" value={purpose} onChangeText={setPurpose} placeholder="e.g. anxiety" />
        <Label>Schedule</Label>
        <Chips options={SCHEDULES} value={sched} onChange={setSched} />
        <Field label="Refill due in (days)" value={refillIn} onChangeText={setRefillIn} keyboardType="number-pad" />
        <Row style={{ justifyContent: 'space-between' }}>
          <Body>Share progress with family</Body>
          <Switch value={share} onValueChange={setShare} />
        </Row>
        <Button title="Save" onPress={save} disabled={!name.trim()} />
      </Sheet>
    </Screen>
  );
}
