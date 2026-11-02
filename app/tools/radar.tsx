import { Ionicons } from '@expo/vector-icons';
import { Stack, router } from 'expo-router';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, StyleSheet, Switch, Text, View } from 'react-native';
import { DateTimeField } from '@/components/DateTimeField';
import { useTogether } from '@/components/together/useTogether';
import { Avatar, Body, Button, Card, Chips, Field, H2, IconButton, Intro, Label, Pill, Row, Screen, Section, Sheet, Small } from '@/components/ui';
import { dayKey, fmtDay, relTime } from '@/lib/dates';
import { friendlyError } from '@/lib/errors';
import { uid } from '@/lib/id';
import { clip } from '@/lib/limits';
import { MAX_RISK_DATES, nextRiskDay, radar, type RadarLevel, type RadarReason, riskDateList, riskDatePassed, riskWindows, type RiskWindow } from '@/lib/safety';
import { canManageFamily } from '@/lib/scores';
import { useFamily } from '@/store/FamilyStore';
import { colors, radius, space, textColor } from '@/theme';
import { CAME_HOME_FROM, type CameHomeFrom } from '@/types';

const LEVEL_COLOR: Record<RadarLevel, string> = { calm: colors.sage, watch: colors.sunrise, huddle: colors.coral };
const LEVEL_ICON: Record<RadarLevel, React.ComponentProps<typeof Ionicons>['name']> = { calm: 'checkmark-circle', watch: 'eye', huddle: 'people' };
const list = (v: unknown): string[] => (Array.isArray(v) ? (v as string[]) : []);

/** Early-warning radar: everyone's small observations in one place, before drift becomes a relapse. */
export default function RadarScreen() {
  const { t, i18n } = useTranslation('safety');
  // Averages read in the app's language ("6,5" in Spanish); the numbers themselves stay numbers.
  const dec = (n: number) => new Intl.NumberFormat(i18n?.language, { maximumFractionDigits: 1 }).format(n);
  const { state, me, member, mode, update, save } = useFamily();
  const { loved, lovedName, helper } = useTogether();
  const [picked, setPickedState] = useState<string | null>(null);
  // The sheet's sign as of now, for a save that answers after the sheet closed or another sign opened.
  const pickedNow = useRef<string | null>(null);
  const setPicked = (v: string | null) => {
    pickedNow.current = v;
    setPickedState(v);
  };
  const [other, setOtherState] = useState('');
  const [note, setNoteState] = useState('');
  // What the boxes hold right now (not as of the last render), so a save that answers clears only the text it sent.
  const otherNow = useRef('');
  const noteNow = useRef('');
  const setOther = (v: string) => {
    otherNow.current = v;
    setOtherState(v);
  };
  const setNote = (v: string) => {
    noteNow.current = v;
    setNoteState(v);
  };
  const [savedSign, setSavedSign] = useState<string | null>(null);
  // Noting a sign waits for the store: a refused one keeps the sheet open, with the reason, for Save again.
  const [saving, setSaving] = useState(false);
  const savingNow = useRef(false);
  const [saveErr, setSaveErr] = useState<string | null>(null);
  // One id per sign being noted: a refused save can still have inserted it, so Save again updates that row.
  const obsId = useRef<{ sign: string; id: string } | null>(null);
  // The other writes here wait for the store too: a refused one keeps its sheet (or this screen) with the reason.
  const [writing, setWriting] = useState<'agenda' | 'home' | 'date' | null>(null);
  const [writeErr, setWriteErr] = useState<{ on: 'agenda' | 'home' | 'date'; text: string } | null>(null);
  const write = async (on: 'agenda' | 'home' | 'date', fn: Parameters<typeof save>[0]) => {
    if (writing) return false;
    setWriting(on);
    setWriteErr(null);
    const refused = await save(fn);
    setWriting(null);
    if (refused) setWriteErr({ on, text: friendlyError(refused) });
    return !refused;
  };
  const errOn = (on: 'agenda' | 'home' | 'date') => (writeErr?.on === on ? <Small style={{ color: colors.coralDeep }}>{writeErr.text}</Small> : null);
  const [homeOpen, setHomeOpen] = useState(false);
  const [homeFrom, setHomeFrom] = useState<CameHomeFrom | null>(null);
  const [homeDay, setHomeDay] = useState(new Date());
  const [dateOpen, setDateOpen] = useState(false);
  const [dateLabel, setDateLabel] = useState('');
  const [dateDay, setDateDay] = useState(new Date());
  const [yearly, setYearly] = useState(true);
  const todayKey = dayKey();
  // Passed one-time dates don't count: they're dropped on the next save.
  const datesFull = state.riskDates.filter((d) => !riskDatePassed(d, todayKey)).length >= MAX_RISK_DATES;
  const pastPick = !yearly && dayKey(dateDay) < todayKey;

  const self = me.role === 'recovery';
  // The facts below (obsessive thinking, appointments, coming home, days in) are the loved one's: only they read them
  // as "you". Anyone else, a second person in recovery included, reads them with the loved one's name.
  const isLoved = !!loved && me.id === loved.id;
  const fullView = helper || (self && state.radarShared);
  // The person in recovery sees only their own observations unless the family shares the radar. The database
  // enforces this for real accounts; the demo holds everyone's, so filter here too.
  const r = radar(self && !state.radarShared ? { ...state, observations: state.observations.filter((o) => o.memberId === me.id) } : state);
  const windows = riskWindows(state);
  const plan = state.relapsePlan;
  const signs = plan.warningSigns.length ? plan.warningSigns : list(t('radar.commonSigns', { returnObjects: true }));
  const usingCommon = !plan.warningSigns.length;

  const observe = async (sign: string) => {
    const clean = clip(sign.trim(), 200);
    if (!clean || savingNow.current) return;
    savingNow.current = true;
    setSaving(true);
    setSaveErr(null);
    if (obsId.current?.sign !== clean) obsId.current = { sign: clean, id: uid() };
    const id = obsId.current.id;
    const sentNote = note;
    const sentOther = other;
    const refused = await save((s) => {
      const kept = s.observations.find((o) => o.id === id);
      const obs = { id, memberId: me.id, sign: clean, note: clip(note.trim(), 500), selfReport: self, createdAt: kept?.createdAt ?? new Date().toISOString() };
      return { ...s, observations: kept ? s.observations.map((o) => (o.id === id ? obs : o)) : [...s.observations, obs] };
    });
    savingNow.current = false;
    setSaving(false);
    if (!refused) obsId.current = null;
    // The Other box was sent only when this sign came from it; a chip's save leaves a draft there alone.
    const fromOther = !!sentOther.trim() && sign === sentOther.trim();
    const otherKept = fromOther && otherNow.current === sentOther;
    const unchanged = noteNow.current === sentNote && (!fromOther || otherKept);
    // Once saved, what was sent leaves the boxes even if the sheet changed meanwhile, so it isn't carried into the next
    // sign's sheet and noted twice; anything typed since stays.
    if (!refused) {
      if (noteNow.current === sentNote) setNote('');
      if (otherKept) setOther('');
    }
    // The sheet was closed or another sign opened meanwhile: that sheet isn't this save's to close or mark.
    if (pickedNow.current !== sign) {
      if (!refused) setSavedSign(clean);
      return;
    }
    if (refused) {
      setSaveErr(friendlyError(refused));
      return;
    }
    setSavedSign(clean);
    // Text typed during the save keeps the sheet open with it: Save again notes it as a new observation (obsId was
    // reset above). Otherwise the sheet closes, its boxes already cleared.
    if (unchanged) setPicked(null);
  };
  const addToPlan = (sign: string) => update((s) => ({ ...s, relapsePlan: { ...s.relapsePlan, warningSigns: [...s.relapsePlan.warningSigns, sign], updatedAt: new Date().toISOString() } }));
  const toAgenda = async () => {
    const text = clip(t('radar.agendaItem', { signs: r.signs.map((x) => x.sign).join(', ') }), 300);
    if (await write('agenda', (s) => ({ ...s, agenda: [...s.agenda, { id: uid(), text, addedBy: me.id, done: false, source: 'manual' }] }))) router.push('/tools/family-meeting');
  };
  const reason = (x: RadarReason) => {
    // The person in recovery (when the radar is shared) reads these about themselves; the sign count is neutral.
    const who = isLoved && x.key !== 'signs' ? 'Self' : '';
    if (x.key === 'craving') return x.prior === undefined ? t(`radar.reasons.cravingNew${who}`, { name: lovedName, recent: dec(x.recent) }) : t(`radar.reasons.craving${who}`, { name: lovedName, recent: dec(x.recent), prior: dec(x.prior) });
    return t(`radar.reasons.${x.key}${who}`, { count: x.count, name: lovedName });
  };
  const windowText = (w: RiskWindow) => {
    // The person in recovery reads these about themselves ("You came home…"), and day 0 reads as today.
    const who = isLoved ? 'Self' : '';
    if (w.kind === 'cameHome') return { title: t(`radar.windows.cameHome${who}${w.daysIn === 0 ? 'Today' : ''}`, { name: lovedName, from: t(`radar.from.${w.from}`), count: w.daysIn }), tip: t('radar.windows.cameHomeTip') };
    if (w.kind === 'relapse') return { title: t(`radar.windows.relapse${who}`, { name: lovedName }), tip: t('radar.windows.relapseTip') };
    if (w.kind === 'early') return { title: t(`radar.windows.early${who}${w.daysIn === 0 ? 'Today' : ''}`, { name: lovedName, count: w.daysIn }), tip: t('radar.windows.earlyTip') };
    const when = w.daysAway === 0 ? t('radar.today') : t('radar.inDays', { count: w.daysAway });
    if (w.kind === 'holiday') return { title: `${t(`radar.holidays.${w.key}`)} · ${when}`, tip: t(`radar.windows.holidayTip${who}`, { name: lovedName }) };
    return { title: `${w.label} · ${when}`, tip: t(`radar.windows.customTip${who}`, { name: lovedName }) };
  };

  return (
    <Screen>
      <Stack.Screen options={{ title: t('radar.title') }} />
      <Intro icon="radio" color={colors.plum}>{self ? t(state.radarShared ? 'radar.selfIntroShared' : 'radar.selfIntro') : t('radar.intro', { name: lovedName })}</Intro>

      {fullView ? (
        <Card tint={`${LEVEL_COLOR[r.level]}14`} style={{ gap: space(2), borderColor: `${LEVEL_COLOR[r.level]}66` }}>
          <Row>
            <Ionicons name={LEVEL_ICON[r.level]} size={24} color={LEVEL_COLOR[r.level]} />
            <H2 style={{ flex: 1, color: textColor(LEVEL_COLOR[r.level]) }}>{t(`radar.level.${r.level}.title`)}</H2>
          </Row>
          <Body>{t(`radar.level.${r.level}.${self ? 'bodySelf' : 'body'}`, { name: lovedName })}</Body>
          {r.reasons.map((x) => (
            <Row key={x.key} style={{ alignItems: 'flex-start' }}>
              <Ionicons name="ellipse" size={8} color={LEVEL_COLOR[r.level]} style={{ marginTop: 7 }} />
              <Small style={{ flex: 1, color: colors.ink }}>{reason(x)}</Small>
            </Row>
          ))}
        </Card>
      ) : null}

      {fullView && r.level === 'huddle' && helper ? (
        <Section title={t('radar.huddleTitle')}>
          <Card tint={colors.coralSoft} style={{ gap: space(2) }}>
            <Body>{t('radar.huddleBody', { name: lovedName })}</Body>
            {plan.steps.length ? <Label>{t('radar.agreedResponse')}</Label> : null}
            {plan.steps.map((st, i) => (
              <Body key={i}><Text style={{ fontWeight: '700' }}>{st.who}:</Text> {st.action}</Body>
            ))}
            {plan.whatWeWillNotDo.length ? <Label>{t('rightNow.weWont')}</Label> : null}
            {plan.whatWeWillNotDo.map((x, i) => (
              <Body key={`w${i}`}>• {x}</Body>
            ))}
            {!plan.steps.length ? <Small>{t('radar.noPlan')}</Small> : null}
            {errOn('agenda')}
            <Button small icon="people-circle" title={writing === 'agenda' ? t('common:actions.oneMoment') : t('radar.toAgenda')} disabled={!!writing} onPress={toAgenda} />
            <Button small kind="secondary" icon="chatbubbles" title={t('radar.practice', { name: lovedName })} onPress={() => router.push({ pathname: '/tools/rehearse', params: { topic: t('radar.practiceTopic', { name: lovedName }) } })} />
            <Button small kind="ghost" icon="git-branch" title={t('radar.openPlan')} onPress={() => router.push('/tools/relapse-plan')} />
          </Card>
        </Section>
      ) : null}

      <Section title={self ? t('radar.noticeSelf') : t('radar.notice')}>
        <Card style={{ gap: space(3) }}>
          {usingCommon ? <Small>{t('radar.commonNote')}</Small> : null}
          <View style={styles.chips}>
            {signs.map((sign) => (
              <Pressable key={sign} accessibilityRole="button" onPress={() => { setPicked(sign); setSavedSign(null); setSaveErr(null); }} style={styles.chip}>
                <Text style={styles.chipText}>{sign}</Text>
              </Pressable>
            ))}
          </View>
          <Row>
            <View style={{ flex: 1 }}>
              <Field placeholder={t('radar.otherPlaceholder')} value={other} onChangeText={setOther} maxLength={200} />
            </View>
            <Button small title={t('radar.noticed')} disabled={!other.trim()} onPress={() => { setPicked(other.trim()); setSavedSign(null); setSaveErr(null); }} />
          </Row>
          {savedSign ? (
            <Row>
              <Ionicons name="checkmark-circle" size={18} color={colors.sage} />
              <Small style={{ flex: 1, color: colors.ink }}>{self ? t('radar.savedSelf') : t('radar.saved', { sign: savedSign })}</Small>
            </Row>
          ) : null}
          <Small>{self ? t('radar.selfPrivacy') : state.radarShared ? t('radar.privacyShared', { name: lovedName }) : t('radar.privacy', { name: lovedName })}</Small>
        </Card>
      </Section>

      {fullView || r.signs.length ? (
        <Section title={t('radar.thisWeek')}>
          {r.signs.length ? (
            <Card style={{ gap: space(3) }}>
              {r.signs.map((g) => (
                <Row key={g.sign} style={{ alignItems: 'flex-start' }}>
                  <View style={[styles.count, { backgroundColor: g.count > 1 ? colors.sunriseSoft : colors.bridgeSoft }]}>
                    <Text style={{ fontWeight: '800', color: colors.ink }}>{g.count}</Text>
                  </View>
                  <View style={{ flex: 1, gap: 4 }}>
                    <Body style={{ fontWeight: '700' }}>{g.sign}</Body>
                    <Row style={{ gap: 4, flexWrap: 'wrap' }}>
                      {g.observers.map((id) => <Avatar key={id} member={member(id)} size={20} />)}
                      <Small>· {relTime(g.last)}</Small>
                      {/* "{{name}} said so too": only when the loved one noted it themselves, and never shown to them about their own words. */}
                      {g.selfReported && !isLoved && !!loved && g.observers.includes(loved.id) ? <Pill text={t('radar.selfReported', { name: lovedName })} color={colors.sage} /> : null}
                    </Row>
                  </View>
                </Row>
              ))}
            </Card>
          ) : (
            <Card><Small>{t('radar.nothingThisWeek')}</Small></Card>
          )}
        </Section>
      ) : null}

      <Section title={t('radar.riskTitle')}>
        <View style={{ gap: space(2) }}>
          {windows.length ? windows.map((w, i) => {
            const x = windowText(w);
            return (
              <Card key={i} tint={w.active ? colors.coralSoft : undefined} style={{ gap: 4 }}>
                <Row>
                  <Ionicons name={w.active ? 'alert-circle' : 'calendar'} size={18} color={w.active ? colors.coral : colors.plum} />
                  <Body style={{ flex: 1, fontWeight: '700' }}>{x.title}</Body>
                  {w.kind === 'custom' && helper ? <IconButton icon="close" color={colors.muted} label={t('common:actions.remove')} onPress={() => update((s) => ({ ...s, riskDates: s.riskDates.filter((d) => d.id !== w.id) }))} /> : null}
                </Row>
                <Small style={{ color: colors.ink }}>{x.tip}</Small>
                {w.kind === 'cameHome' || w.kind === 'relapse' ? <Button small kind="secondary" icon="medkit" title={t('radar.checkNaloxone')} onPress={() => router.push('/tools/naloxone')} /> : null}
              </Card>
            );
          }) : <Card><Small>{t('radar.noRisk')}</Small></Card>}
          {helper ? (
            <Row style={{ gap: space(2) }}>
              <Button small kind="secondary" icon="home" title={t('radar.cameHome', { name: lovedName })} onPress={() => { setHomeFrom(null); setHomeDay(new Date()); setHomeOpen(true); }} style={{ flex: 1 }} />
              <Button small kind="secondary" icon="calendar" title={t('radar.addDate')} onPress={() => { setDateLabel(''); setDateDay(new Date()); setYearly(true); setDateOpen(true); }} style={{ flex: 1 }} />
            </Row>
          ) : null}
        </View>
      </Section>

      {/* Who may change it is who the server lets (is_family_approver): approvers, and a stand-in when none has an account. */}
      {helper && canManageFamily(me, state.members, mode === 'demo') && state.members.some((m) => m.role === 'recovery') ? (
        <Section title={t('radar.shareTitle')}>
          <Card style={{ gap: space(2) }}>
            <Row>
              <Body style={{ flex: 1 }}>{t('radar.share', { name: lovedName })}</Body>
              <Switch value={state.radarShared} onValueChange={(v) => update((s) => ({ ...s, radarShared: v }))} accessibilityLabel={t('radar.share', { name: lovedName })} />
            </Row>
            <Small>{t('radar.shareWhy', { name: lovedName })}</Small>
          </Card>
        </Section>
      ) : null}

      <Sheet visible={picked !== null} onClose={() => { setPicked(null); setSaveErr(null); }} title={picked ?? ''}>
        <Field label={t('radar.noteLabel')} placeholder={t('radar.notePlaceholder')} value={note} onChangeText={setNote} multiline maxLength={500} />
        {saveErr ? <Small style={{ color: colors.coralDeep }}>{saveErr}</Small> : null}
        <Button icon="eye" title={saving ? t('common:actions.oneMoment') : self ? t('radar.saveSelf') : t('radar.save')} disabled={saving} onPress={() => picked && observe(picked)} />
        {picked && helper && !plan.warningSigns.includes(picked) ? (
          <Button kind="ghost" icon="add-circle" title={t('radar.addToPlan')} onPress={() => addToPlan(picked)} />
        ) : null}
      </Sheet>

      <Sheet visible={homeOpen} onClose={() => { setHomeOpen(false); setWriteErr(null); }} title={t('radar.cameHome', { name: lovedName })}>
        <Label>{t('radar.cameHomeFrom')}</Label>
        <Chips options={CAME_HOME_FROM} value={homeFrom} onChange={setHomeFrom} labels={Object.fromEntries(CAME_HOME_FROM.map((f) => [f, t(`radar.fromLabel.${f}`)]))} />
        <Label>{t('radar.cameHomeDay')}</Label>
        <DateTimeField value={homeDay} onChange={setHomeDay} label={t('radar.cameHomeDay')} />
        <Small>{t('radar.cameHomeWhy', { name: lovedName })}</Small>
        {errOn('home')}
        <Button icon="home" title={writing === 'home' ? t('common:actions.oneMoment') : t('radar.cameHomeSave')} disabled={!homeFrom || !!writing} onPress={async () => {
          if (!homeFrom) return;
          if (await write('home', (s) => ({ ...s, cameHome: { from: homeFrom, day: dayKey(homeDay), by: me.id } }))) setHomeOpen(false);
        }} />
        {state.cameHome ? <Small>{t('radar.cameHomeLast', { from: t(`radar.fromLabel.${state.cameHome.from}`), day: fmtDay(state.cameHome.day) })}</Small> : null}
      </Sheet>

      <Sheet visible={dateOpen} onClose={() => { setDateOpen(false); setWriteErr(null); }} title={t('radar.addDate')}>
        <Field label={t('radar.dateLabel')} placeholder={t('radar.datePlaceholder', { name: lovedName })} value={dateLabel} onChangeText={setDateLabel} maxLength={80} />
        {/* A one-time date in the past would never show: from today on (a yearly one can be any day, e.g. a loss years ago). */}
        <DateTimeField value={dateDay} onChange={setDateDay} label={t('radar.addDate')} minimumDate={yearly ? undefined : startOfToday()} />
        <Row>
          <Body style={{ flex: 1 }}>{t('radar.yearly')}</Body>
          <Switch value={yearly} onValueChange={setYearly} accessibilityLabel={t('radar.yearly')} />
        </Row>
        {pastPick ? <Small style={{ color: colors.coralDeep }}>{t('radar.datePast')}</Small> : null}
        {datesFull ? <Small style={{ color: colors.coralDeep }}>{t('radar.dateLimit')}</Small> : null}
        {errOn('date')}
        <Button icon="calendar" title={writing === 'date' ? t('common:actions.oneMoment') : t('radar.dateSave')} disabled={!dateLabel.trim() || datesFull || pastPick || !!writing} onPress={async () => {
          // Passed one-time dates are dropped as this saves, so they don't count against the limit for good.
          const today = dayKey();
          if (await write('date', (s) => ({ ...s, riskDates: [...s.riskDates.filter((d) => !riskDatePassed(d, today)), { id: uid(), day: dayKey(dateDay), label: clip(dateLabel.trim(), 80), yearly }] }))) setDateOpen(false);
        }} />
        {state.riskDates.length ? (
          <View style={{ gap: space(2) }}>
            <Label>{t('radar.datesTitle')}</Label>
            {/* Every saved date, also those further out than the two weeks above, each with Remove. */}
            {riskDateList(state.riskDates, todayKey).map((d) => (
              <Row key={d.id}>
                <View style={{ flex: 1 }}>
                  <Body>{d.label}</Body>
                  <Small>{d.yearly ? `${fmtDay(nextRiskDay(d, todayKey))} · ${t('radar.yearly')}` : fmtDay(d.day)}</Small>
                </View>
                <IconButton icon="close" color={colors.muted} label={`${t('common:actions.remove')}: ${d.label}`} onPress={() => update((s) => ({ ...s, riskDates: s.riskDates.filter((x) => x.id !== d.id) }))} />
              </Row>
            ))}
          </View>
        ) : null}
      </Sheet>
    </Screen>
  );
}

const startOfToday = () => {
  const d = new Date();
  d.setHours(0, 0, 0, 0);
  return d;
};

const styles = StyleSheet.create({
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { paddingHorizontal: space(3), paddingVertical: space(2), borderRadius: radius.pill, borderWidth: 1.5, borderColor: colors.line, backgroundColor: colors.card },
  chipText: { fontSize: 14, fontWeight: '600', color: colors.ink },
  count: { width: 30, height: 30, borderRadius: 15, alignItems: 'center', justifyContent: 'center' },
});
