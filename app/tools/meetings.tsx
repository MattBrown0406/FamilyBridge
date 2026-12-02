import { router, Stack } from 'expo-router';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { ConfirmButton } from '@/components/ConfirmButton';
import { FamilySquaresOffer } from '@/components/ServiceOffers';
import { Avatar, Body, Button, Card, Chips, Field, H2, Intro, isPickable, Label, MemberPicker, Pill, Progress, Row, Screen, Section, Sheet, Small, TextCol } from '@/components/ui';
import { addDays, dayKey, fmtDay } from '@/lib/dates';
import { friendlyError } from '@/lib/errors';
import { checkinFor, CHECKOUT_HOURS, isApproximate, stayMinutes } from '@/lib/locationRules';
import { serverNowMs } from '@/lib/serverClock';
import { capturePlace } from '@/lib/place';
import { uid } from '@/lib/id';
import { withNewRow } from '@/lib/newRow';
import { canManageFamily, familyMembers, managesMedsFor, meetingsThisWeek } from '@/lib/scores';
import { useFamily } from '@/store/FamilyStore';
import { colors, space } from '@/theme';
import type { LocationCheckin, MeetingType, Place, Verification } from '@/types';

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

  // "Checked in at the place" is backed by the phone only when someone logs their own meeting, today, on this phone.
  // Anyone else's, or an earlier day's, stays what the person says.
  const recordsPlace = verification === 'location' && who === me.id && when === 'today';
  // The place read for this entry, kept across tries so a retry doesn't ask the phone again.
  const placeRead = useRef<{ place: Place; readAt: number } | null>(null);
  // Its row's id, kept across tries like the log's own.
  const newCheckinId = useRef<string | null>(null);

  const save = async () => {
    if (inFlight.current) return;
    inFlight.current = true;
    setSaving(true);
    setFailed(null);
    let place: Place | null = null;
    if (recordsPlace) {
      try {
        // A place read more than two minutes ago is read again: a check-in says where the phone is now, not where it
        // was when an earlier try failed.
        if (!placeRead.current || Date.now() - placeRead.current.readAt > 2 * 60e3) placeRead.current = { place: await capturePlace({ sample: mode === 'demo' }), readAt: Date.now() };
        place = placeRead.current.place;
      } catch (e) {
        inFlight.current = false;
        setSaving(false);
        return setFailed(t(e instanceof Error && e.message === 'location-denied' ? 'checkIn.denied' : 'checkIn.unavailable'));
      }
    }
    const date = dayKey(addDays(new Date(), -WHEN.indexOf(when)));
    // The sheet stays until the answer: a refused save keeps what was typed and says why.
    const id = (newId.current ??= uid());
    const checkinId = (newCheckinId.current ??= uid());
    void saveEdit((s) => {
      const meetings = withNewRow(s.meetings, { id, memberId: who, type: kind, name: name.trim(), date, verification, takeaway: takeaway.trim() || undefined }, { first: true });
      // The check-in names the log it belongs to, and takes the meeting's name as its label.
      const checkin: LocationCheckin | null = place ? { id: checkinId, memberId: who, kind: 'meeting', meetingLogId: id, label: name.trim().slice(0, 120), at: new Date().toISOString(), lat: place.lat, lng: place.lng, accuracyM: place.accuracyM, place: place.place } : null;
      // No place this time (someone else's meeting, another day, another way of backing it up): a check-in of mine that
      // an earlier try left on this log goes, so it can't stand as a record for what is saved now.
      const locationCheckins = checkin ? withNewRow(s.locationCheckins, checkin, { first: true, keep: ['at'] })
        : s.locationCheckins.some((c) => c.meetingLogId === id && c.memberId === me.id) ? s.locationCheckins.filter((c) => !(c.meetingLogId === id && c.memberId === me.id))
        : s.locationCheckins;
      return meetings === s.meetings && locationCheckins === s.locationCheckins ? s : { ...s, meetings, locationCheckins };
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
    placeRead.current = null;
    newCheckinId.current = null;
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

  const [leaving, setLeaving] = useState<string | null>(null);
  // Shown on the card that was tapped: the top of the screen is out of sight from down the list.
  const [outFailed, setOutFailed] = useState<{ id: string; text: string } | null>(null);
  const checkOut = async (c: LocationCheckin) => {
    if (leaving) return;
    setLeaving(c.id);
    setOutFailed(null);
    try {
      // The sample family never asks for the phone's real location (as on the Location screen).
      const p = await capturePlace({ sample: mode === 'demo' });
      const refused = await saveEdit((s) => ({ ...s, locationCheckins: s.locationCheckins.map((x) => (x.id === c.id && !x.outAt ? { ...x, outAt: new Date().toISOString(), outLat: p.lat, outLng: p.lng, outPlace: p.place } : x)) }));
      if (refused) setOutFailed({ id: c.id, text: friendlyError(refused) });
    } catch (e) {
      setOutFailed({ id: c.id, text: t(e instanceof Error && e.message === 'location-denied' ? 'checkIn.denied' : 'checkIn.unavailable') });
    } finally {
      setLeaving(null);
    }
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
      <Button kind="secondary" title={t('find')} icon="search" onPress={() => router.push('/tools/meeting-finder')} />
      {failed && !open ? <Small style={{ color: colors.coralDeep }}>{failed}</Small> : null}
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
          // A check-in the phone recorded for this log (helpers see everyone's; the person in recovery only their own).
          // The demo holds the whole family's rows on the phone, so the server's rule is applied here too: a helper's
          // place is never shown to the person in recovery.
          const linked = checkinFor(state, m.id);
          // And a check-in counts only for the person who made it: one left behind by an earlier try, for a log since
          // saved as someone else's, says nothing about them.
          const checkin = linked && linked.memberId === m.memberId && (linked.memberId === me.id || me.role !== 'recovery') ? linked : undefined;
          const stayed = checkin ? stayMinutes(checkin) : undefined;
          const canLeave = !!checkin && checkin.memberId === me.id && !checkin.outAt && serverNowMs() - new Date(checkin.at).getTime() < CHECKOUT_HOURS * 3600e3;
          return (
            <Card key={m.id} style={{ gap: 6 }}>
              <Row wrap style={{ justifyContent: 'space-between' }}>
                <TextCol row>
                  <Avatar member={p} size={28} />
                  <Body style={{ fontWeight: '700', flex: 1 }}>{title}</Body>
                </TextCol>
                <Pill text={TYPE_LABEL[m.type] ?? m.type} color={p?.color} />
              </Row>
              <Row style={{ flexWrap: 'wrap', gap: 6 }}>
                <Small>
                  {p?.name} · {fmtDay(m.date)}
                </Small>
                {/* The person logging simply picks this and nothing is checked: what they say, not proof. */}
                {checkin ? (
                  <Pill text={t('checkIn.recorded')} icon="location" color={colors.bridge} />
                ) : (
                  <Pill text={VERIFY_LABEL[m.verification]} icon="person" color={colors.muted} />
                )}
              </Row>
              {/* Where, and for how long, on a line of its own: a place name is too long for the label. */}
              {checkin && (checkin.place || stayed !== undefined) ? (
                <Small style={{ color: colors.ink }}>
                  {[checkin.place && isApproximate(checkin.accuracyM) ? t('checkIn.near', { place: checkin.place }) : checkin.place, stayed !== undefined ? t('checkIn.stayed', { count: stayed }) : ''].filter(Boolean).join(' · ')}
                </Small>
              ) : null}
              {canLeave ? <Button small kind="secondary" icon="exit-outline" title={leaving === checkin!.id ? t('common:actions.oneMoment') : t('checkIn.out')} disabled={!!leaving} onPress={() => checkOut(checkin!)} /> : null}
              {checkin && outFailed?.id === checkin.id ? <Small style={{ color: colors.coralDeep }}>{outFailed.text}</Small> : null}
              {m.takeaway ? <Body style={{ fontStyle: 'italic', color: colors.muted }}>"{m.takeaway}"</Body> : null}
              {/* As the server allows: that person, whoever acts for them, or a parent or partner. */}
              {managesMedsFor(state, me.id, mode === 'synced', m.memberId) || canManageFamily(me, state.members, mode === 'demo') ? (
                <ConfirmButton title={t('common:actions.delete')} message={t('deleteConfirm')} icon="trash-outline" onConfirm={() => void update((s) => ({ ...s, meetings: s.meetings.filter((x) => x.id !== m.id), locationCheckins: s.locationCheckins.filter((c) => c.meetingLogId !== m.id) }))} />
              ) : null}
            </Card>
          );
        })}
      </Section>

      <Sheet visible={open} onClose={() => { if (!saving) { setOpen(false); setFailed(null); placeRead.current = null; } }} title={t('logMeeting')}>
        <Label>{t('sheet.whoWent')}</Label>
        <MemberPicker value={who} onChange={setWho} />
        <Label>{t('sheet.type')}</Label>
        <Chips options={TYPES} value={kind} onChange={setKind} labels={TYPE_LABEL} />
        <Field label={t('sheet.name')} value={name} onChangeText={setName} placeholder={t('sheet.namePlaceholder')} />
        <Label>{t('sheet.when')}</Label>
        <Chips options={WHEN} value={when} onChange={setWhen} labels={WHEN_LABEL} />
        <Label>{t('sheet.verification')}</Label>
        <Chips options={VERIFY} value={verification} onChange={setVerification} labels={VERIFY_LABEL} />
        {verification === 'location' ? <Small>{t(recordsPlace ? 'checkIn.hintOn' : 'checkIn.hintOff')}</Small> : null}
        <Field label={t('sheet.takeaway')} value={takeaway} onChangeText={setTakeaway} multiline />
        {failed ? <Small style={{ color: colors.coralDeep }}>{failed}</Small> : null}
        <Button title={saving ? t('common:actions.oneMoment') : t('common:actions.save')} disabled={saving} onPress={save} />
      </Sheet>
    </Screen>
  );
}
