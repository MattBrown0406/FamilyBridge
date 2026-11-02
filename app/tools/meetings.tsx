import { Stack } from 'expo-router';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { ConfirmButton } from '@/components/ConfirmButton';
import { FamilySquaresOffer } from '@/components/ServiceOffers';
import { Avatar, Body, Button, Card, Chips, Field, H2, Intro, isPickable, Label, MemberPicker, Pill, Progress, Row, Screen, Section, Sheet, Small } from '@/components/ui';
import { addDays, dayKey, fmtDay } from '@/lib/dates';
import { friendlyError } from '@/lib/errors';
import { uid } from '@/lib/id';
import { withNewRow } from '@/lib/newRow';
import { canManageFamily, familyMembers, managesMedsFor, meetingsThisWeek } from '@/lib/scores';
import { useFamily } from '@/store/FamilyStore';
import { colors, space } from '@/theme';
import type { MeetingType, Verification } from '@/types';

const TYPES: readonly MeetingType[] = ['AA', 'NA', 'SMART', 'Celebrate Recovery', 'Al-Anon', 'Nar-Anon', 'CRAFT group', 'Family Squares', 'Other'];
const VERIFY: readonly Verification[] = ['self', 'sponsor', 'photo', 'location'];
const WHEN = ['today', 'yesterday', 'twoDaysAgo'] as const;

export default function Meetings() {
  const { t } = useTranslation('meetings');
  const { state, me, member, mode, update, save: saveEdit } = useFamily();
  const TYPE_LABEL = Object.fromEntries(TYPES.map((k) => [k, t(`types.${k}`)])) as Record<MeetingType, string>;
  const VERIFY_LABEL = Object.fromEntries(VERIFY.map((v) => [v, t(`verify.${v}`)])) as Record<Verification, string>;
  const WHEN_LABEL = Object.fromEntries(WHEN.map((w) => [w, t(`when.${w}`)])) as Record<(typeof WHEN)[number], string>;
  const [open, setOpen] = useState(false);
  const defaultWho = me.role === 'professional' ? familyMembers(state)[0]?.id ?? me.id : me.id;
  const [pickedWho, setWho] = useState(defaultWho);
  // The first render can run on demo data; once the real family loads, an id from it is no longer a choice.
  const who = isPickable(state.members, pickedWho) ? pickedWho : defaultWho;
  // null until picked: the default follows whoever the meeting is for, worked out at render so it holds after a refresh.
  const [kindPick, setKind] = useState<MeetingType | null>(null);
  const kind: MeetingType = kindPick ?? ((member(who) ?? me).role === 'recovery' ? 'AA' : 'Al-Anon');
  const [name, setName] = useState('');
  const [verification, setVerification] = useState<Verification>('self');
  const [when, setWhen] = useState<(typeof WHEN)[number]>('today');
  const [takeaway, setTakeaway] = useState('');
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  // Holds off a second tap made before the re-render that disables the button.
  const inFlight = useRef(false);
  // One id across tries: a save can land and lose its answer, and trying again must not add a second row.
  const newId = useRef<string | null>(null);
  const people = familyMembers(state);
  const logs = [...state.meetings].sort((a, b) => b.date.localeCompare(a.date));

  const save = () => {
    if (inFlight.current) return;
    inFlight.current = true;
    setSaving(true);
    setFailed(null);
    const date = dayKey(addDays(new Date(), -WHEN.indexOf(when)));
    // The sheet stays until the answer: a refused save keeps what was typed and says why.
    const id = (newId.current ??= uid());
    void saveEdit((s) => {
      const meetings = withNewRow(s.meetings, { id, memberId: who, type: kind, name: name.trim(), date, verification, takeaway: takeaway.trim() || undefined }, { first: true });
      return meetings === s.meetings ? s : { ...s, meetings };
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
    setTakeaway('');
    setWhen('today');
    setVerification('self');
  };
  // Back on the list after a lost answer: it saved, so the form starts fresh and the next entry gets its own id.
  const openSheet = () => {
    if (state.meetings.some((x) => x.id === newId.current)) clearForm();
    setOpen(true);
  };

  const setGoal = (id: string, delta: number) =>
    update((s) => ({ ...s, meetingGoals: { ...s.meetingGoals, [id]: Math.max(0, Math.min(14, (s.meetingGoals[id] ?? 0) + delta)) } }));

  return (
    <Screen>
      <Stack.Screen options={{ title: t('title') }} />
      <Intro icon="people" color={colors.bridge}>
        {t('intro')}
      </Intro>
      <Button title={t('logMeeting')} icon="add" onPress={openSheet} />
      <FamilySquaresOffer />

      <Section title={t('weeklyGoals')}>
        {people.map((p) => {
          const goal = state.meetingGoals[p.id] ?? 0;
          const done = meetingsThisWeek(state, p.id);
          return (
            <Card key={p.id} style={{ gap: space(2) }}>
              <Row style={{ justifyContent: 'space-between' }}>
                <Row style={{ flex: 1, minWidth: 0 }}>
                  <Avatar member={p} />
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <H2 style={{ fontSize: 15 }}>{p.name}</H2>
                    <Small>{goal ? t('progress', { done, count: goal }) : t('progressNoGoal', { done })}</Small>
                  </View>
                </Row>
                <Row style={{ gap: 4, flexShrink: 0 }}>
                  <Button small kind="secondary" title="−" accessibilityLabel={t('goalLower', { name: p.name })} onPress={() => setGoal(p.id, -1)} />
                  <Button small kind="secondary" title="+" accessibilityLabel={t('goalRaise', { name: p.name })} onPress={() => setGoal(p.id, 1)} />
                </Row>
              </Row>
              <Progress value={goal ? done / goal : 0} color={done >= goal && goal > 0 ? colors.sage : p.color} />
            </Card>
          );
        })}
      </Section>

      <Section title={t('recent')}>
        {logs.map((m) => {
          const p = member(m.memberId);
          // No name given: show the meeting type in the reader's language (older logs saved the English type key as the name).
          const title = m.name && m.name !== m.type ? m.name : TYPE_LABEL[m.type] ?? m.type;
          return (
            <Card key={m.id} style={{ gap: 6 }}>
              <Row style={{ justifyContent: 'space-between' }}>
                <Row style={{ flex: 1 }}>
                  <Avatar member={p} size={28} />
                  <Body style={{ fontWeight: '700', flex: 1 }}>{title}</Body>
                </Row>
                <Pill text={TYPE_LABEL[m.type] ?? m.type} color={p?.color} />
              </Row>
              <Row style={{ flexWrap: 'wrap', gap: 6 }}>
                <Small>
                  {p?.name} · {fmtDay(m.date)}
                </Small>
                {/* The person logging simply picks this and nothing is checked: what they say, not proof. */}
                <Pill text={VERIFY_LABEL[m.verification]} icon="person" color={colors.muted} />
              </Row>
              {m.takeaway ? <Body style={{ fontStyle: 'italic', color: colors.muted }}>"{m.takeaway}"</Body> : null}
              {/* As the server allows: that person, whoever acts for them, or a parent or partner. */}
              {managesMedsFor(state, me.id, mode === 'synced', m.memberId) || canManageFamily(me, state.members, mode === 'demo') ? (
                <ConfirmButton title={t('common:actions.delete')} message={t('deleteConfirm')} icon="trash-outline" onConfirm={() => void update((s) => ({ ...s, meetings: s.meetings.filter((x) => x.id !== m.id) }))} />
              ) : null}
            </Card>
          );
        })}
      </Section>

      <Sheet visible={open} onClose={() => { if (!saving) { setOpen(false); setFailed(null); } }} title={t('logMeeting')}>
        <Label>{t('sheet.whoWent')}</Label>
        <MemberPicker value={who} onChange={setWho} />
        <Label>{t('sheet.type')}</Label>
        <Chips options={TYPES} value={kind} onChange={setKind} labels={TYPE_LABEL} />
        <Field label={t('sheet.name')} value={name} onChangeText={setName} placeholder={t('sheet.namePlaceholder')} />
        <Label>{t('sheet.when')}</Label>
        <Chips options={WHEN} value={when} onChange={setWhen} labels={WHEN_LABEL} />
        <Label>{t('sheet.verification')}</Label>
        <Chips options={VERIFY} value={verification} onChange={setVerification} labels={VERIFY_LABEL} />
        <Field label={t('sheet.takeaway')} value={takeaway} onChangeText={setTakeaway} multiline />
        {failed ? <Small style={{ color: colors.coralDeep }}>{failed}</Small> : null}
        <Button title={saving ? t('common:actions.oneMoment') : t('common:actions.save')} disabled={saving} onPress={save} />
      </Sheet>
    </Screen>
  );
}
