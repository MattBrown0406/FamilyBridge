import { Ionicons } from '@expo/vector-icons';
import { Stack } from 'expo-router';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Linking, Platform, Switch, View } from 'react-native';
import { ConfirmButton } from '@/components/ConfirmButton';
import { Avatar, Body, Button, Card, Empty, Field, H2, Intro, Label, MemberPicker, Pill, Row, Screen, Section, Small, TextCol } from '@/components/ui';
import { fmtWhen } from '@/lib/dates';
import { friendlyError } from '@/lib/errors';
import { uid } from '@/lib/id';
import { askBlocked, canAsk, isApproximate, mapsUrl, openCheckin, requestState, sharingOn, stayMinutes, waitingFor, type RequestState } from '@/lib/locationRules';
import { withNewRow } from '@/lib/newRow';
import { capturePlace } from '@/lib/place';
import { serverNowMs } from '@/lib/serverClock';
import { useNow } from '@/lib/useNow';
import { currentRelease, licensedPractices } from '@/lib/chatRelease';
import { useFamily } from '@/store/FamilyStore';
import { colors, space } from '@/theme';
import type { LocationCheckin, LocationRequest } from '@/types';

const STATE_COLOR: Record<RequestState, string> = { pending: colors.sunrise, shared: colors.sage, declined: colors.muted, expired: colors.muted };
const openMap = (p: { lat: number; lng: number }, label: string) => Linking.openURL(mapsUrl(p, label, Platform.OS === 'ios')).catch(() => {});

/**
 * Location check-ins: "I'm here", and "where are you right now?". Always one moment, shared by the person's own tap.
 * Nothing is tracked in the background, and nobody is asked who hasn't turned asking on for themselves.
 */
export default function LocationCheckins() {
  const { t } = useTranslation('location');
  const { state, me, member, mode, save } = useFamily();
  // Paying practices this person's own release covers: they see this person's check-ins too.
  const releasedPractice = licensedPractices(state).filter((p) => me && currentRelease(state.chatReleases, me.id, p.orgId)?.answer === 'signed').map((p) => p.name).join(', ') || null;
  // Requests lapse, and check-ins close, by the server's clock: a phone whose own clock is off must not show a live
  // request as lapsed.
  const nowMs = serverNowMs(useNow());
  const helper = me.role !== 'recovery';
  // Someone in the family's list as a professional (a counsellor, a sponsor) is not one of its helpers for location:
  // they neither see the family's check-ins nor ask (the server's rule too).
  const seesFamily = helper && me.role !== 'professional';
  const [another, setAnother] = useState(false);
  const [label, setLabel] = useState('');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [onCard, setOnCard] = useState<{ id: string; text: string } | null>(null);
  // One id across tries: a save can land and lose its answer, and trying again must not add a second row.
  const newCheckin = useRef<string | null>(null);
  const newRequest = useRef<string | null>(null);
  // Holds off a second tap made before the re-render that disables the buttons.
  const running = useRef(false);

  const askable = canAsk(state, me, mode === 'demo');
  const [pickedWho, setWho] = useState('');
  const who = askable.some((m) => m.id === pickedWho) ? pickedWho : askable[0]?.id ?? '';
  const blocked = who ? askBlocked(state, me.id, who, nowMs) : null;
  const waiting = waitingFor(state, me.id, nowMs);
  const mineOn = sharingOn(state, me.id);
  const open = openCheckin(state, me.id, nowMs);
  // The demo keeps the whole family's rows on the phone; the same rules as the server's are applied to what is shown.
  const requests = state.locationRequests.filter((r) => r.requesterId === me.id || r.targetId === me.id).sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  const checkins = state.locationCheckins.filter((c) => c.memberId === me.id || seesFamily).sort((a, b) => b.at.localeCompare(a.at));
  const nameOf = (id: string) => member(id)?.name ?? t('someone');

  const locationProblem = (e: unknown) => t(e instanceof Error && e.message === 'location-denied' ? 'errors.denied' : 'errors.unavailable');
  const begin = (what: string): boolean => {
    if (running.current || busy) return false;
    running.current = true;
    setProblem(null);
    setBusy(what);
    return true;
  };
  const stop = () => {
    running.current = false;
    setBusy(null);
  };
  const finish = (refused: string | null, done?: () => void) => {
    stop();
    if (refused) setProblem(friendlyError(refused));
    else done?.();
  };

  const checkIn = async () => {
    if (!begin('checkin')) return;
    // A save that landed with its answer lost shows up in the family: the next check-in is a new one, with its own id.
    if (state.locationCheckins.some((c) => c.id === newCheckin.current)) newCheckin.current = null;
    try {
      const p = await capturePlace({ sample: mode === 'demo' });
      const id = (newCheckin.current ??= uid());
      const row: LocationCheckin = { id, memberId: me.id, kind: 'checkin', label: label.trim().slice(0, 120), at: new Date().toISOString(), lat: p.lat, lng: p.lng, accuracyM: p.accuracyM, place: p.place };
      finish(await save((s) => ({ ...s, locationCheckins: withNewRow(s.locationCheckins, row, { first: true, keep: ['at'] }) })), () => {
        newCheckin.current = null;
        setLabel('');
        setAnother(false);
      });
    } catch (e) {
      stop();
      setProblem(locationProblem(e));
    }
  };

  const checkOut = async (c: LocationCheckin) => {
    if (!begin(`out-${c.id}`)) return;
    try {
      const p = await capturePlace({ sample: mode === 'demo' });
      finish(await save((s) => ({ ...s, locationCheckins: s.locationCheckins.map((x) => (x.id === c.id && !x.outAt ? { ...x, outAt: new Date().toISOString(), outLat: p.lat, outLng: p.lng, outPlace: p.place } : x)) })));
    } catch (e) {
      stop();
      setProblem(locationProblem(e));
    }
  };

  const ask = async () => {
    if (!who || blocked || !begin('ask')) return;
    // As for a check-in: a request that landed with its answer lost is in the family now, and this is a new one.
    if (state.locationRequests.some((r) => r.id === newRequest.current)) newRequest.current = null;
    const id = (newRequest.current ??= uid());
    const at = new Date();
    const row: LocationRequest = { id, requesterId: me.id, targetId: who, note: note.trim().slice(0, 200), status: 'pending', createdAt: at.toISOString(), expiresAt: new Date(at.getTime() + 2 * 3600e3).toISOString() };
    finish(await save((s) => ({ ...s, locationRequests: withNewRow(s.locationRequests, row, { first: true, keep: ['createdAt', 'expiresAt', 'status'] }) })), () => {
      newRequest.current = null;
      setNote('');
    });
  };

  const answer = async (r: LocationRequest, share: boolean) => {
    if (!begin(`answer-${r.id}`)) return;
    try {
      const p = share ? await capturePlace({ sample: mode === 'demo' }) : null;
      const respondedAt = new Date().toISOString();
      finish(await save((s) => ({
        ...s,
        locationRequests: s.locationRequests.map((x) => (x.id !== r.id || x.status !== 'pending' ? x
          : p ? { ...x, status: 'shared' as const, respondedAt, lat: p.lat, lng: p.lng, accuracyM: p.accuracyM, place: p.place }
          : { ...x, status: 'declined' as const, respondedAt })),
      })));
    } catch (e) {
      stop();
      setProblem(locationProblem(e));
    }
  };

  const setSharing = async (on: boolean) => {
    if (!begin('sharing')) return;
    finish(await save((s) => ({
      ...s,
      locationSharing: on ? (sharingOn(s, me.id) ? s.locationSharing : [...s.locationSharing, { memberId: me.id, since: new Date().toISOString() }]) : s.locationSharing.filter((x) => x.memberId !== me.id),
    })));
  };

  // Said on the card itself: far down the history, the top of the screen is out of sight.
  const cancel = (r: LocationRequest) => { setOnCard(null); return save((s) => ({ ...s, locationRequests: s.locationRequests.filter((x) => x.id !== r.id) })).then((refused) => { if (refused) setOnCard({ id: r.id, text: friendlyError(refused) }); }); };
  const remove = (c: LocationCheckin) => { setOnCard(null); return save((s) => ({ ...s, locationCheckins: s.locationCheckins.filter((x) => x.id !== c.id) })).then((refused) => { if (refused) setOnCard({ id: c.id, text: friendlyError(refused) }); }); };

  // A rough point (Precise Location off) is said to be rough: it can be miles from where the person is.
  // The pin and the name stay on one line together (a long name wraps beside its pin, not under it); Map sits below.
  const placeLine = (place: string | undefined, lat: number | undefined, lng: number | undefined, mapLabel: string, accuracyM?: number) => (
    <View style={{ gap: 6 }}>
      <Row style={{ gap: 8, alignItems: 'flex-start' }}>
        <Ionicons name="location" size={16} color={colors.bridge} style={{ marginTop: 2 }} />
        <Small style={{ color: colors.ink, flex: 1 }}>
          {isApproximate(accuracyM) ? (place ? t('place.approx', { place }) : t('place.approxUnnamed')) : place || t(lat !== undefined ? 'place.unnamed' : 'place.cleared')}
        </Small>
      </Row>
      {lat !== undefined && lng !== undefined ? (
        <Row><Button small kind="ghost" icon="map-outline" title={t('place.map')} onPress={() => openMap({ lat, lng }, mapLabel)} /></Row>
      ) : null}
    </View>
  );

  return (
    <Screen>
      <Stack.Screen options={{ title: t('title') }} />
      <Intro icon="location" color={colors.bridge}>{t('intro')}</Intro>
      {/* Honest about who else sees a check-in: the practice that pays for the family, under this person's release. */}
      {releasedPractice ? <Small>{t('practiceSees', { practice: releasedPractice })}</Small> : null}
      {problem ? <Card tint={colors.coralSoft}><Body>{problem}</Body></Card> : null}

      {waiting.length ? (
        <Section title={t('waiting.title')}>
          {waiting.map((r) => (
            <Card key={r.id} tint={colors.sunriseSoft} style={{ gap: space(2) }}>
              <Row>
                <Avatar member={member(r.requesterId)} size={28} />
                <H2 style={{ flex: 1, fontSize: 16 }}>{t('waiting.asks', { name: nameOf(r.requesterId) })}</H2>
              </Row>
              {r.note ? <Body style={{ fontStyle: 'italic' }}>“{r.note}”</Body> : null}
              <Small style={{ color: colors.ink }}>{t('waiting.onlyThey', { name: nameOf(r.requesterId) })}</Small>
              <Row style={{ flexWrap: 'wrap', gap: 8 }}>
                <Button small icon="location" title={busy === `answer-${r.id}` ? t('common:actions.oneMoment') : t('waiting.share')} disabled={!!busy} onPress={() => answer(r, true)} />
                <Button small kind="secondary" title={t('waiting.notNow')} disabled={!!busy} onPress={() => answer(r, false)} />
              </Row>
            </Card>
          ))}
        </Section>
      ) : null}

      <Section title={t('here.title')}>
        {open ? (
          <Card tint={colors.sageSoft} style={{ gap: space(2) }}>
            <H2 style={{ fontSize: 16 }}>{t('here.in', { when: fmtWhen(open.at) })}</H2>
            {open.label ? <Body>{open.label}</Body> : null}
            {placeLine(open.place, open.lat, open.lng, open.label, open.accuracyM)}
            <Button small icon="exit-outline" title={busy === `out-${open.id}` ? t('common:actions.oneMoment') : t('here.out')} disabled={!!busy} onPress={() => checkOut(open)} />
            <Small>{t('here.outHint')}</Small>
            {/* Somewhere new without checking out first: the earlier check-in simply has no check-out. */}
            {another ? null : <Button small kind="ghost" icon="add" title={t('here.another')} disabled={!!busy} onPress={() => setAnother(true)} />}
          </Card>
        ) : null}
        {!open || another ? (
          <Card style={{ gap: space(2) }}>
            <Field label={t('here.label')} value={label} onChangeText={(v) => setLabel(v.slice(0, 120))} placeholder={t('here.placeholder')} />
            <Button icon="location" title={busy === 'checkin' ? t('common:actions.oneMoment') : t('here.button')} disabled={!!busy} onPress={checkIn} />
            <Small>{t(helper ? 'here.whoHelper' : 'here.whoRecovery')}</Small>
          </Card>
        ) : null}
      </Section>

      {seesFamily ? (
        <Section title={t('ask.title')}>
          {askable.length ? (
            <Card style={{ gap: space(2) }}>
              <Label>{t('ask.who')}</Label>
              <MemberPicker value={who} onChange={setWho} only={askable.map((m) => m.id)} />
              <Field label={t('ask.note')} value={note} onChangeText={(v) => setNote(v.slice(0, 200))} placeholder={t('ask.placeholder')} />
              {blocked ? <Small style={{ color: colors.coralDeep }}>{t(`ask.${blocked}`, { name: nameOf(who) })}</Small> : null}
              <Button icon="help-circle" title={busy === 'ask' ? t('common:actions.oneMoment') : t('ask.button', { name: nameOf(who) })} disabled={!!busy || !!blocked} onPress={ask} />
              <Small>{t('ask.hint')}</Small>
            </Card>
          ) : (
            <Card><Small style={{ color: colors.ink }}>{t('ask.nobody')}</Small></Card>
          )}
        </Section>
      ) : null}

      <Section title={t('sharing.title')}>
        <Card style={{ gap: space(2) }}>
          <Row>
            <View style={{ flex: 1 }}>
              <Body>{t('sharing.toggle')}</Body>
              <Small>{t(mineOn ? 'sharing.on' : 'sharing.off')}</Small>
            </View>
            <Switch value={mineOn} disabled={!!busy} onValueChange={setSharing} accessibilityLabel={t('sharing.toggle')} />
          </Row>
          <Small style={{ color: colors.ink }}>{t('sharing.promise')}</Small>
        </Card>
      </Section>

      <Section title={t('history.title')}>
        {!requests.length && !checkins.length ? <Empty icon="location-outline" title={t('history.emptyTitle')} body={t('history.emptyBody')} /> : null}
        {requests.map((r) => {
          const st = requestState(r, nowMs);
          const sent = r.requesterId === me.id;
          return (
            <Card key={r.id} style={{ gap: space(1.5) }}>
              <Row wrap style={{ justifyContent: 'space-between' }}>
                <TextCol row>
                  <Avatar member={member(sent ? r.targetId : r.requesterId)} size={28} />
                  <Body style={{ flex: 1, fontWeight: '700' }}>{t(sent ? 'history.youAsked' : 'history.askedYou', { name: nameOf(sent ? r.targetId : r.requesterId) })}</Body>
                </TextCol>
                <Pill text={t(`state.${st}`)} color={STATE_COLOR[st]} />
              </Row>
              <Small>{fmtWhen(r.createdAt)}</Small>
              {r.note ? <Small style={{ color: colors.ink }}>“{r.note}”</Small> : null}
              {st === 'shared' ? placeLine(r.place, r.lat, r.lng, nameOf(r.targetId), r.accuracyM) : null}
              {sent && st === 'pending' ? <ConfirmButton title={t('history.cancel')} message={t('history.cancelConfirm')} icon="close" onConfirm={() => cancel(r)} /> : null}
              {onCard?.id === r.id ? <Small style={{ color: colors.coralDeep }}>{onCard.text}</Small> : null}
            </Card>
          );
        })}
        {checkins.map((c) => {
          const mins = stayMinutes(c);
          const p = member(c.memberId);
          return (
            <Card key={c.id} style={{ gap: space(1.5) }}>
              <Row wrap style={{ justifyContent: 'space-between' }}>
                <TextCol row>
                  <Avatar member={p} size={28} />
                  <Body style={{ flex: 1, fontWeight: '700' }}>{c.label || t(c.kind === 'meeting' ? 'history.meeting' : 'history.checkin', { name: p?.name ?? '' })}</Body>
                </TextCol>
                <Pill text={t(c.kind === 'meeting' ? 'kind.meeting' : 'kind.checkin')} icon={c.kind === 'meeting' ? 'people' : 'location'} color={colors.bridge} />
              </Row>
              <Small>
                {p?.name} · {fmtWhen(c.at)}
                {mins !== undefined ? ` · ${t('history.stayed', { count: mins })}` : ''}
              </Small>
              {placeLine(c.place, c.lat, c.lng, c.label || p?.name || '', c.accuracyM)}
              {c.memberId === me.id ? <ConfirmButton title={t('common:actions.delete')} message={t('history.deleteConfirm')} icon="trash-outline" onConfirm={() => remove(c)} /> : null}
              {onCard?.id === c.id ? <Small style={{ color: colors.coralDeep }}>{onCard.text}</Small> : null}
            </Card>
          );
        })}
        <Small>{t('history.retention')}</Small>
      </Section>
    </Screen>
  );
}
