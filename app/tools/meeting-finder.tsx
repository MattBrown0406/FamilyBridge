import { Ionicons } from '@expo/vector-icons';
import { Stack } from 'expo-router';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, Linking, Platform, View } from 'react-native';
import { Body, Button, Card, Chips, Empty, Field, H2, Intro, Label, Pill, Row, Screen, Section, Small, TextCol } from '@/components/ui';
import { AA_MEETING_GUIDE, FELLOWSHIPS, type Fellowship, type FellowshipKey, type SearchKey } from '@/data/fellowships';
import { dayKey, fmtTime, fmtWhen } from '@/lib/dates';
import { friendlyError } from '@/lib/errors';
import { uid } from '@/lib/id';
import { mapsSearchUrl, mapsUrl } from '@/lib/locationRules';
import { clockText, demoMeetings, meetingsNear, meetingsOnline, openable, RADII, weekdayName, type FoundMeeting, type MeetingResults, type Radius, type SearchError } from '@/lib/meetingFinder';
import { withNewRow } from '@/lib/newRow';
import { capturePlace, findPlace } from '@/lib/place';
import { useFamily } from '@/store/FamilyStore';
import { colors, space } from '@/theme';

const AUDIENCES = ['recovery', 'family'] as const;
type Audience = (typeof AUDIENCES)[number];
const MODES = ['near', 'online'] as const;
type SearchMode = (typeof MODES)[number];
const open = (url: string) => Linking.openURL(url).catch(() => {});

/** Find a meeting: searched in the app where a fellowship publishes its list, and a link to its own finder where it doesn't. */
export default function MeetingFinder() {
  const { t } = useTranslation('finder');
  const { me, mode, save } = useFamily();
  const live = mode === 'synced';
  const [audience, setAudience] = useState<Audience>(me.role === 'recovery' ? 'recovery' : 'family');
  const [picked, setPicked] = useState<FellowshipKey | null>(null);
  const [how, setHow] = useState<SearchMode>('near');
  const [where, setWhere] = useState('');
  const [at, setAt] = useState<{ lat: number; lng: number; label: string } | null>(null);
  const today = new Date().getDay();
  const [day, setDay] = useState<number>(today);
  const [radius, setRadius] = useState<Radius>(15);
  const [busy, setBusy] = useState<'locating' | 'searching' | null>(null);
  const [results, setResults] = useState<MeetingResults | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [logged, setLogged] = useState<Record<string, 'saving' | 'saved'>>({});
  // Only the newest search's answer is shown: an older one that comes back late is dropped.
  const asked = useRef(0);
  // The day and distance as they are now, for a search that starts after the phone has said where it is.
  const latest = useRef({ day, radius });
  latest.current = { day, radius };
  // A choice changed with nothing new to search for: whatever is still on its way no longer belongs on screen.
  const drop = () => {
    asked.current++;
    setBusy(null);
  };
  // One row per meeting however often "I went" is tried: a save can land and lose its answer.
  const wentIds = useRef<Record<string, string>>({});

  const groups = FELLOWSHIPS.filter((f) => f.audience === audience);
  const searchable = groups.filter((f) => f.search);
  const linked = groups.filter((f) => !f.search);
  const current = searchable.find((f) => f.key === picked) ?? searchable[0];
  const name = (f: Fellowship) => t(`groups.${f.key}.name`);
  const DAYS = [0, 1, 2, 3, 4, 5, 6].map((i) => (today + i) % 7);
  const dayLabel = (d: number) => (d === today ? t('common:time.today') : d === (today + 1) % 7 ? t('common:time.tomorrow') : weekdayName(d));
  const failure = (e: unknown): string => {
    const why = (e instanceof Error ? e.message : '') as SearchError;
    return why === 'slow_down' ? t('errors.slowDown') : why === 'unreachable' ? t('errors.unreachable') : why === 'sign_in' ? friendlyError('please sign in') : friendlyError('network request failed');
  };

  const run = async (f: Fellowship, m: SearchMode, point: { lat: number; lng: number } | null, d: number, r: Radius) => {
    if (!f.search) return;
    const mine = ++asked.current;
    setProblem(null);
    setBusy('searching');
    try {
      const out = !live ? demoMeetings(m, d) : m === 'online' ? await meetingsOnline(f.search as SearchKey) : await meetingsNear(f.search as SearchKey, point!, r, d);
      if (asked.current === mine) setResults(out);
    } catch (e) {
      if (asked.current === mine) {
        setResults(null);
        setProblem(failure(e));
      }
    } finally {
      if (asked.current === mine) setBusy(null);
    }
  };

  const useMyLocation = async () => {
    if (!current) return;
    // The demo shows samples: it has no use for where anyone is, so it never asks.
    if (!live) return void run(current, 'near', null, day, radius);
    const mine = ++asked.current;
    setProblem(null);
    setBusy('locating');
    try {
      const p = await capturePlace();
      // Another fellowship, "online", or the family side was chosen meanwhile: this search is no longer wanted.
      if (asked.current !== mine) return;
      const point = { lat: p.lat, lng: p.lng, label: p.place?.split(',').slice(-2).join(',').trim() || t('where.near') };
      setAt(point);
      await run(current, 'near', point, latest.current.day, latest.current.radius);
    } catch (e) {
      if (asked.current !== mine) return;
      setBusy(null);
      setProblem(t(e instanceof Error && e.message === 'location-denied' ? 'errors.locationDenied' : 'errors.locationUnavailable'));
    }
  };

  const searchTyped = async () => {
    if (!current || where.trim().length < 2) return;
    if (!live) return void run(current, 'near', null, day, radius);
    const mine = ++asked.current;
    setProblem(null);
    setBusy('locating');
    const typed = where.trim();
    const hit = await findPlace(typed);
    if (asked.current !== mine) return;
    if (!hit) {
      setBusy(null);
      setProblem(t(Platform.OS === 'web' ? 'errors.typedOnWeb' : 'errors.placeNotFound'));
      return;
    }
    const point = { ...hit, label: typed };
    setAt(point);
    await run(current, 'near', point, latest.current.day, latest.current.radius);
  };

  const choose = (key: FellowshipKey) => {
    setPicked(key);
    setResults(null);
    setProblem(null);
    const f = searchable.find((x) => x.key === key);
    const m: SearchMode = f?.onlineSearch ? how : 'near';
    setHow(m);
    if (f && (m === 'online' || at || !live)) void run(f, m, at, day, radius);
    else drop();
  };
  const changeHow = (m: SearchMode) => {
    setHow(m);
    setResults(null);
    setProblem(null);
    if (current && (m === 'online' || at || !live)) void run(current, m, at, day, radius);
    else drop();
  };
  const changeDay = (d: number) => {
    setDay(d);
    if (current && (at || !live)) void run(current, 'near', at, d, radius);
  };
  const changeRadius = (r: Radius) => {
    setRadius(r);
    if (current && (at || !live)) void run(current, 'near', at, day, r);
  };

  // Sample meetings carry the same ids under every fellowship: what was logged is kept per fellowship.
  const wentKey = (m: FoundMeeting) => `${current?.key ?? ''}:${m.id}`;
  // "I went": straight into the Meeting Tracker, as what the person says (nothing here checks it).
  const went = (m: FoundMeeting) => {
    const k = wentKey(m);
    if (!current || logged[k]) return;
    setLogged((x) => ({ ...x, [k]: 'saving' }));
    const id = (wentIds.current[k] ??= uid());
    void save((s) => ({ ...s, meetings: withNewRow(s.meetings, { id, memberId: me.id, type: current.logAs, name: m.name.slice(0, 80), date: dayKey(), verification: 'self' as const }, { first: true }) })).then((refused) => {
      setLogged((x) => {
        const next = { ...x };
        if (refused) delete next[k];
        else next[k] = 'saved';
        return next;
      });
      if (refused) setProblem(friendlyError(refused));
    });
  };

  // Today's list starts with what is still to come; what already met today follows under its own heading.
  const nowClock = (() => {
    const d = new Date(Date.now() - 15 * 60e3);
    // Just after midnight that is still yesterday: nothing today has met yet.
    return d.getDay() !== today ? '00:00' : `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  })();
  const isEarlier = (m: FoundMeeting) => how === 'near' && day === today && !!m.time && m.time < nowClock;
  const upcoming = (results?.meetings ?? []).filter((m) => !isEarlier(m));
  const earlier = (results?.meetings ?? []).filter(isEarlier);

  const meetingCard = (m: FoundMeeting) => {
    // An online meeting's start is an exact moment, often in another time zone: on the person's own day it shows as a
    // time, on another day (tomorrow already, for an evening list) with the day as well.
    const startsToday = !!m.startsAt && dayKey(new Date(m.startsAt)) === dayKey();
    const when = m.startsAt ? (startsToday ? fmtTime(m.startsAt) : fmtWhen(m.startsAt)) : m.time ? clockText(m.time) : t('result.noTime');
    const whereText = [m.place, m.address].filter(Boolean).join(' · ');
    const hasPoint = m.lat !== undefined && m.lng !== undefined;
    return (
      <Card key={m.id} style={{ gap: space(2) }}>
        <Row wrap style={{ justifyContent: 'space-between', alignItems: 'flex-start' }}>
          <TextCol style={{ gap: 2 }}>
            <H2 style={{ fontSize: 16 }}>{m.name}</H2>
            <Small style={{ color: colors.ink }}>
              {when}
              {m.miles !== undefined ? ` · ${t('result.miles', { miles: m.miles < 10 ? m.miles.toFixed(1) : Math.round(m.miles) })}` : ''}
            </Small>
          </TextCol>
          {m.online ? <Pill text={t(m.inPerson ? 'result.hybrid' : 'result.online')} icon="videocam" color={colors.plum} /> : null}
        </Row>
        {whereText ? <Small>{whereText}</Small> : null}
        {m.tags.length ? (
          <Row style={{ flexWrap: 'wrap', gap: 6 }}>
            {m.tags.map((tag) => <Pill key={tag} text={t(`tags.${tag}`)} color={colors.muted} />)}
          </Row>
        ) : null}
        {m.notes ? <Small numberOfLines={3}>{m.notes}</Small> : null}
        {m.phone && !openable(m.url) ? <Small style={{ color: colors.ink }}>{t('result.phone', { phone: m.phone })}</Small> : null}
        <Row style={{ flexWrap: 'wrap', gap: 8 }}>
          {m.inPerson && (hasPoint || m.address) ? (
            <Button small kind="secondary" icon="navigate" title={t('result.directions')}
              onPress={() => open(hasPoint ? mapsUrl({ lat: m.lat!, lng: m.lng! }, m.place || m.name, Platform.OS === 'ios') : mapsSearchUrl(m.address, Platform.OS === 'ios'))} />
          ) : null}
          {openable(m.url) ? <Button small kind="secondary" icon="videocam" title={t('result.join')} onPress={() => open(m.url!)} /> : null}
          {/* Logged as today's: offered only for a meeting that meets today here (an online one by its start, whatever
              day it is where it is held). */}
          {(m.startsAt ? startsToday : m.day == null || m.day === today) ? (
            <Button small kind={logged[wentKey(m)] === 'saved' ? 'success' : 'ghost'} icon={logged[wentKey(m)] === 'saved' ? 'checkmark' : 'add'} disabled={!!logged[wentKey(m)]}
              title={logged[wentKey(m)] === 'saved' ? t('result.logged') : t('result.went')} onPress={() => went(m)} />
          ) : null}
        </Row>
      </Card>
    );
  };

  const linkCard = (f: Fellowship) => (
    <Card key={f.key} style={{ gap: space(2) }}>
      <H2 style={{ fontSize: 16 }}>{name(f)}</H2>
      <Small style={{ color: colors.ink }}>{t(`groups.${f.key}.blurb`)}</Small>
      <Row style={{ flexWrap: 'wrap', gap: 8 }}>
        <Button small kind="secondary" icon="open-outline" title={t('links.find')} onPress={() => open(f.find)} />
        {f.online ? <Button small kind="secondary" icon="videocam" title={t('links.online')} onPress={() => open(f.online!)} /> : null}
      </Row>
    </Card>
  );

  return (
    <Screen>
      <Stack.Screen options={{ title: t('title') }} />
      <Intro icon="search" color={colors.bridge}>{t('intro')}</Intro>
      <Chips options={AUDIENCES} value={audience} onChange={(a) => { drop(); setAudience(a); setPicked(null); setResults(null); setProblem(null); setHow('near'); }}
        labels={{ recovery: t('audience.recovery'), family: t('audience.family') }} />

      {searchable.length && current ? (
        <Section title={t('search.title')}>
          <Card style={{ gap: space(3) }}>
            <Chips options={searchable.map((f) => f.key)} value={current.key} onChange={choose} labels={Object.fromEntries(searchable.map((f) => [f.key, t(`groups.${f.key}.short`)]))} />
            {current.onlineSearch ? (
              <Chips options={MODES} value={how} onChange={changeHow} labels={{ near: t('search.near'), online: t('search.online') }} />
            ) : null}
            {how === 'near' ? (
              <>
                <Button icon="locate" title={busy === 'locating' ? t('where.finding') : t('where.mine')} disabled={!!busy} onPress={useMyLocation} />
                <Small>{t('where.privacy')}</Small>
                {Platform.OS !== 'web' ? (
                  <Row style={{ alignItems: 'flex-end', gap: 8 }}>
                    <View style={{ flex: 1 }}>
                      <Field label={t('where.typed')} value={where} onChangeText={setWhere} placeholder={t('where.placeholder')} returnKeyType="search" onSubmitEditing={searchTyped} autoCapitalize="words" />
                    </View>
                    <Button small kind="secondary" icon="search" title={t('where.go')} disabled={!!busy || where.trim().length < 2} onPress={searchTyped} />
                  </Row>
                ) : null}
                <Label>{t('search.day')}</Label>
                <Chips options={DAYS.map(String)} value={String(day)} onChange={(d) => changeDay(Number(d))} labels={Object.fromEntries(DAYS.map((d) => [String(d), dayLabel(d)]))} />
                <Label>{t('search.within')}</Label>
                <Chips options={RADII.map(String)} value={String(radius)} onChange={(r) => changeRadius(Number(r) as Radius)} labels={Object.fromEntries(RADII.map((r) => [String(r), t('search.miles', { count: r })]))} />
              </>
            ) : (
              <Small>{t(current.search === 'aa' ? 'search.onlineAa' : 'search.onlineDay')}</Small>
            )}
          </Card>

          {!live ? <Small>{t(process.env.EXPO_PUBLIC_DEMO_SITE === '1' ? 'demo.noteSite' : 'demo.note')}</Small> : null}
          {problem ? (
            <Card tint={colors.coralSoft} style={{ gap: space(2) }}>
              <Body>{problem}</Body>
              <Button small kind="secondary" icon="open-outline" title={t('links.official', { name: t(`groups.${current.key}.short`) })} onPress={() => open(current.find)} />
            </Card>
          ) : null}
          {busy === 'searching' ? (
            <Card style={{ alignItems: 'center', gap: space(2) }}>
              <ActivityIndicator color={colors.bridge} />
              <Small>{t('search.searching', { name: t(`groups.${current.key}.short`) })}</Small>
            </Card>
          ) : null}

          {results && !busy ? (
            <>
              {!results.covered ? (
                // No open list is kept for this place: say so plainly, and point to the fellowship's own finder.
                <Card tint={colors.sunriseSoft} style={{ gap: space(2) }}>
                  <Row>
                    <Ionicons name="information-circle" size={20} color={colors.sunriseDeep} />
                    <H2 style={{ flex: 1, fontSize: 16 }}>{t('uncovered.title')}</H2>
                  </Row>
                  <Body>{t('uncovered.body')}</Body>
                  <Row style={{ flexWrap: 'wrap', gap: 8 }}>
                    <Button small icon="phone-portrait" title={t('uncovered.app')} onPress={() => open(AA_MEETING_GUIDE)} />
                    <Button small kind="secondary" icon="open-outline" title={t('uncovered.site')} onPress={() => open(current.find)} />
                    <Button small kind="secondary" icon="videocam" title={t('uncovered.online')} onPress={() => changeHow('online')} />
                  </Row>
                </Card>
              ) : null}
              {results.meetings.length ? (
                <>
                  <Small>
                    {!results.covered ? `${t('found.neighbor')} ` : ''}
                    {how === 'near' ? t('found.near', { count: results.meetings.length, day: dayLabel(day), place: at?.label ?? t('where.near') }) : t('found.online', { count: results.meetings.length })}
                    {results.truncated ? ` ${t(how === 'near' ? 'found.moreNear' : 'found.moreOnline')}` : ''}
                  </Small>
                  {upcoming.map(meetingCard)}
                  {earlier.length ? <Label>{t('found.earlier')}</Label> : null}
                  {earlier.map(meetingCard)}
                  <Small>{results.areas.length ? t('found.source', { areas: results.areas.join(', ') }) : ''} {t('found.confirm')}</Small>
                  <Button small kind="ghost" icon="open-outline" title={t('links.official', { name: t(`groups.${current.key}.short`) })} onPress={() => open(current.find)} />
                </>
              ) : results.covered ? (
                <Card style={{ gap: space(2) }}>
                  <Empty icon="search-outline" title={t('none.title')} body={t(how === 'near' ? 'none.near' : 'none.online')} />
                  <Row style={{ flexWrap: 'wrap', gap: 8, justifyContent: 'center' }}>
                    <Button small kind="secondary" icon="open-outline" title={t('links.official', { name: t(`groups.${current.key}.short`) })} onPress={() => open(current.find)} />
                    {current.online ? <Button small kind="secondary" icon="videocam" title={t('links.online')} onPress={() => open(current.online!)} /> : null}
                  </Row>
                </Card>
              ) : null}
            </>
          ) : null}
        </Section>
      ) : null}

      <Section title={t(searchable.length ? 'links.moreTitle' : 'links.familyTitle')}>
        <Small>{t(searchable.length ? 'links.moreIntro' : 'links.familyIntro')}</Small>
        {linked.map(linkCard)}
        {current && audience === 'recovery' && current.online && !current.onlineSearch ? (
          <Button small kind="ghost" icon="videocam" title={t('links.onlineFor', { name: t(`groups.${current.key}.short`) })} onPress={() => open(current.online!)} />
        ) : null}
      </Section>
      <Small>{t('disclaimer')}</Small>
    </Screen>
  );
}
