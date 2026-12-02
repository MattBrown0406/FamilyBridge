import { Ionicons } from '@expo/vector-icons';
import { useOncePerRender } from '@/components/useBusy';
import { Stack, router } from 'expo-router';
import { useState, useRef } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, StyleSheet, Switch, Text, View } from 'react-native';
import { DateTimeField } from '@/components/DateTimeField';
import { ConfirmButton } from '@/components/ConfirmButton';
import { useTogether } from '@/components/together/useTogether';
import { Avatar, Body, Button, Card, Chips, Field, H2, IconButton, Intro, Label, Pill, Row, Screen, Section, Sheet, Small } from '@/components/ui';
import { friendlyError } from '@/lib/errors';
import { carryText } from '@/lib/talk';
import { dayKey, fmtDay, fmtDayYear, relTime } from '@/lib/dates';
import { uid } from '@/lib/id';
import { clip } from '@/lib/limits';
import { addRiskDate, liveRiskDates, MAX_RISK_DATES, ownObservationIds, radar, type RadarLevel, type RadarReason, removeRiskDate, riskWindows, type RiskWindow, savedRiskDates } from '@/lib/safety';
import { canManageFamily } from '@/lib/scores';
import { useFamily } from '@/store/FamilyStore';
import { colors, radius, space, textColor } from '@/theme';
import { CAME_HOME_FROM, type CameHomeFrom } from '@/types';

/** How far ahead the high-risk cards look, in days. */
const HORIZON = 14;
const LEVEL_COLOR: Record<RadarLevel, string> = { calm: colors.sage, watch: colors.sunrise, huddle: colors.coral };
const LEVEL_ICON: Record<RadarLevel, React.ComponentProps<typeof Ionicons>['name']> = { calm: 'checkmark-circle', watch: 'eye', huddle: 'people' };
const list = (v: unknown): string[] => (Array.isArray(v) ? (v as string[]) : []);

/** Early-warning radar: everyone's small observations in one place, before drift becomes a relapse. */
export default function RadarScreen() {
  const { t } = useTranslation('safety');
  const { state, me, member, update, save, mode } = useFamily();
  const observing = useRef(false);
  const observeId = useRef<{ sign: string; id: string } | null>(null);
  const [observeFailed, setObserveFailed] = useState<string | null>(null);
  const { lovedName, helper } = useTogether();
  const [picked, setPicked] = useState<string | null>(null);
  const lastSign = useRef<string | null>(null);
  // A note kept from closing the sheet belongs to that sign: another one starts clean.
  const pickSign = (sign: string) => {
    if (lastSign.current !== sign) {
      setNote('');
      setObserveFailed(null);
    }
    lastSign.current = sign;
    setPicked(sign);
    setSavedSign(null);
  };
  const [other, setOther] = useState('');
  // One add per tap: a second tap before the box clears would add the same line twice.
  const once = useOncePerRender();
  const [note, setNote] = useState('');
  const [savedSign, setSavedSign] = useState<string | null>(null);
  const [homeOpen, setHomeOpen] = useState(false);
  const [homeFrom, setHomeFrom] = useState<CameHomeFrom | null>(null);
  const [homeDay, setHomeDay] = useState(new Date());
  const [dateOpen, setDateOpen] = useState(false);
  const [dateLabel, setDateLabel] = useState('');
  const [dateDay, setDateDay] = useState(new Date());
  const [yearly, setYearly] = useState(true);
  const [dateNote, setDateNote] = useState<'duplicate' | 'full' | 'past' | null>(null);
  const [removeFailed, setRemoveFailed] = useState<string | null>(null);

  const self = me.role === 'recovery';
  const fullView = helper || (self && state.radarShared);
  // The person in recovery sees only their own observations unless the family shares the radar. The database
  // enforces this for real accounts; the demo holds everyone's, so filter here too.
  const r = radar(self && !state.radarShared ? { ...state, observations: state.observations.filter((o) => o.memberId === me.id) } : state);
  // Hard dates, a homecoming and a possible return to use are the helpers' notes about this person: they see them only
  // when the family shares the radar. The holidays and early recovery stay, in their own words.
  const windows = riskWindows(state, new Date(), HORIZON).filter((w) => !self || state.radarShared || (w.kind !== 'custom' && w.kind !== 'cameHome' && w.kind !== 'relapse'));
  // Every saved hard date still to come that has no card above yet (those show the next two weeks): without this a date
  // saved for months ahead looked like it hadn't saved, and could never be removed.
  const later = !self || state.radarShared ? savedRiskDates(state).filter((d) => d.daysAway > HORIZON) : [];
  const datesFull = liveRiskDates(state.riskDates).length >= MAX_RISK_DATES;
  const plan = state.relapsePlan;
  // The plan's signs first; the common ones stay, so adding one to the plan doesn't take the others away.
  const common = list(t('radar.commonSigns', { returnObjects: true }));
  const signs = [...plan.warningSigns, ...common.filter((c) => !plan.warningSigns.includes(c))];
  const usingCommon = !plan.warningSigns.length;

  const observe = async (sign: string) => {
    const clean = clip(sign.trim(), 200);
    if (!clean || observing.current) return;
    observing.current = true;
    setObserveFailed(null);
    // One id across tries of the same sign: a save can land and lose its answer.
    if (observeId.current?.sign !== clean) observeId.current = { sign: clean, id: uid() };
    const { id } = observeId.current;
    const refused = await save((s) => (s.observations.some((x) => x.id === id) ? s : { ...s, observations: [...s.observations, { id, memberId: me.id, sign: clean, note: clip(note.trim(), 500), selfReport: self, createdAt: new Date().toISOString() }] }));
    observing.current = false;
    // "Your family will see this" only once it's there; what was typed stays to try again.
    if (refused) return setObserveFailed(friendlyError(refused));
    observeId.current = null;
    setSavedSign(clean);
    setPicked(null);
    setOther('');
    setNote('');
  };
  // A mistaken tap can be taken back: my own notes of this sign this week (the server lets anyone delete their own).
  const removeMine = async (sign: string) => {
    setRemoveFailed(null);
    const ids = ownObservationIds(state, me.id, sign);
    if (!ids.length) return;
    const refused = await save((s) => ({ ...s, observations: s.observations.filter((o) => !(o.memberId === me.id && ids.includes(o.id))) }));
    if (refused) setRemoveFailed(friendlyError(refused));
    else setSavedSign(null);
  };
  const addToPlan = (sign: string) => update((s) => ({ ...s, relapsePlan: { ...s.relapsePlan, warningSigns: [...s.relapsePlan.warningSigns, sign], updatedAt: new Date().toISOString() } }));
  const toAgenda = () => {
    const text = clip(t('radar.agendaItem', { signs: r.signs.map((x) => x.sign).join(', ') }), 300);
    update((s) => ({ ...s, agenda: [...s.agenda, { id: uid(), text, addedBy: me.id, done: false, source: 'manual', helpersOnly: true }] }));
    router.push('/tools/family-meeting');
  };
  // The helpers' words talk about {{name}}; the person in recovery reads the same facts as "you".
  const words = (key: string) => (self ? `radar.self.${key}` : `radar.${key}`);
  const reason = (x: RadarReason) => {
    if (x.key === 'craving') return x.prior === undefined ? t(words('reasons.cravingNew'), { name: lovedName, recent: x.recent }) : t(words('reasons.craving'), { name: lovedName, recent: x.recent, prior: x.prior });
    return t(x.key === 'signs' ? 'radar.reasons.signs' : words(`reasons.${x.key}`), { count: x.count, name: lovedName });
  };
  const windowText = (w: RiskWindow) => {
    if (w.kind === 'cameHome') return { title: t(words(w.daysIn === 0 ? 'windows.cameHomeToday' : 'windows.cameHome'), { name: lovedName, from: t(`radar.from.${w.from}`), count: w.daysIn }), tip: t(words('windows.cameHomeTip')) };
    if (w.kind === 'relapse') return { title: t(words('windows.relapse'), { name: lovedName }), tip: t(words('windows.relapseTip')) };
    if (w.kind === 'early') return { title: t(words('windows.early'), { name: lovedName, count: w.daysIn }), tip: t(words('windows.earlyTip')) };
    const when = w.daysAway === 0 ? t('radar.today') : t('radar.inDays', { count: w.daysAway });
    if (w.kind === 'holiday') return { title: `${t(`radar.holidays.${w.key}`)} · ${when}`, tip: t(words('windows.holidayTip'), { name: lovedName }) };
    return { title: `${w.label} · ${when}`, tip: t(words('windows.customTip'), { name: lovedName }) };
  };

  return (
    <Screen>
      <Stack.Screen options={{ title: t('radar.title') }} />
      <Intro icon="radio" color={colors.plum}>{self ? t(state.radarShared ? 'radar.self.introShared' : 'radar.selfIntro') : t('radar.intro', { name: lovedName })}</Intro>

      {fullView ? (
        <Card tint={`${LEVEL_COLOR[r.level]}14`} style={{ gap: space(2), borderColor: `${LEVEL_COLOR[r.level]}66` }}>
          <Row>
            <Ionicons name={LEVEL_ICON[r.level]} size={24} color={LEVEL_COLOR[r.level]} />
            <H2 style={{ flex: 1, color: textColor(LEVEL_COLOR[r.level]) }}>{t(`radar.level.${r.level}.title`)}</H2>
          </Row>
          <Body>{t(words(`level.${r.level}.body`), { name: lovedName })}</Body>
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
            <Button small icon="people-circle" title={t('radar.toAgenda')} onPress={toAgenda} />
            <Button small kind="secondary" icon="chatbubbles" title={t('radar.practice', { name: lovedName })} onPress={() => router.push({ pathname: '/tools/rehearse', params: { topic: carryText(t('radar.practiceTopic', { name: lovedName })) } })} />
            <Button small kind="ghost" icon="git-branch" title={t('radar.openPlan')} onPress={() => router.push('/tools/relapse-plan')} />
          </Card>
        </Section>
      ) : null}

      <Section title={self ? t('radar.noticeSelf') : t('radar.notice')}>
        <Card style={{ gap: space(3) }}>
          {usingCommon ? <Small>{t('radar.commonNote')}</Small> : null}
          <View style={styles.chips}>
            {signs.map((sign) => (
              <Pressable key={sign} accessibilityRole="button" onPress={() => pickSign(sign)} style={styles.chip}>
                <Text style={styles.chipText}>{sign}</Text>
              </Pressable>
            ))}
          </View>
          <Row>
            <View style={{ flex: 1 }}>
              <Field placeholder={t('radar.otherPlaceholder')} value={other} onChangeText={setOther} maxLength={200} />
            </View>
            <Button small title={t('radar.noticed')} disabled={!other.trim()} onPress={() => pickSign(other.trim())} />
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
                      {g.selfReported ? <Pill text={t(words('selfReported'), { name: lovedName })} color={colors.sage} /> : null}
                    </Row>
                    {g.observers.includes(me.id) ? (
                      <ConfirmButton title={t('radar.removeMine')} message={t('radar.removeMineConfirm')} confirmTitle={t('common:actions.remove')} icon="trash" onConfirm={() => removeMine(g.sign)} />
                    ) : null}
                  </View>
                </Row>
              ))}
              {removeFailed ? <Small style={{ color: colors.coralDeep }}>{removeFailed}</Small> : null}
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
                  {w.kind === 'custom' && helper ? <IconButton icon="close" color={colors.muted} label={t('common:actions.remove')} onPress={() => update((s) => ({ ...s, riskDates: removeRiskDate(s.riskDates, w.id) }))} /> : null}
                </Row>
                <Small style={{ color: colors.ink }}>{x.tip}</Small>
                {w.kind === 'cameHome' || w.kind === 'relapse' ? <Button small kind="secondary" icon="medkit" title={t('radar.checkNaloxone')} onPress={() => router.push('/tools/naloxone')} /> : null}
              </Card>
            );
          }) : <Card><Small>{t('radar.noRisk')}</Small></Card>}
          {later.length ? (
            <Card style={{ gap: space(2) }}>
              <Label>{t('radar.savedDates')}</Label>
              {later.map((d) => (
                <Row key={d.id}>
                  <Ionicons name="calendar-outline" size={18} color={colors.plum} />
                  <View style={{ flex: 1, minWidth: 0 }}>
                    <Body style={{ fontWeight: '700' }}>{d.label}</Body>
                    <Small>{d.yearly ? t('radar.savedDateYearly', { day: fmtDay(d.day) }) : fmtDayYear(d.day)}</Small>
                  </View>
                  {helper ? <IconButton icon="close" color={colors.muted} label={t('common:actions.remove')} onPress={() => update((s) => ({ ...s, riskDates: removeRiskDate(s.riskDates, d.id) }))} /> : null}
                </Row>
              ))}
            </Card>
          ) : null}
          {helper ? (
            <Row style={{ gap: space(2) }}>
              <Button small kind="secondary" icon="home" title={(() => { const s = t('radar.cameHome', { name: lovedName }); return s.charAt(0).toUpperCase() + s.slice(1); })()} onPress={() => { setHomeFrom(null); setHomeDay(new Date()); setHomeOpen(true); }} style={{ flex: 1 }} />
              <Button small kind="secondary" icon="calendar" title={t('radar.addDate')} onPress={() => { setDateLabel(''); setDateDay(new Date()); setYearly(true); setDateNote(null); setDateOpen(true); }} style={{ flex: 1 }} />
            </Row>
          ) : null}
        </View>
      </Section>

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

      <Sheet visible={picked !== null} onClose={() => setPicked(null)} title={picked ?? ''}>
        <Field label={t('radar.noteLabel')} placeholder={t('radar.notePlaceholder')} value={note} onChangeText={setNote} multiline maxLength={500} />
        <Button icon="eye" title={self ? t('radar.saveSelf') : t('radar.save')} onPress={() => picked && observe(picked)} />
        {observeFailed ? <Small style={{ color: colors.coralDeep }}>{observeFailed}</Small> : null}
        {picked && helper && !plan.warningSigns.includes(picked) ? (
          <Button kind="ghost" icon="add-circle" title={t('radar.addToPlan')} onPress={() => addToPlan(picked)} />
        ) : null}
      </Sheet>

      <Sheet visible={homeOpen} onClose={() => setHomeOpen(false)} title={t('radar.cameHome', { name: lovedName })}>
        <Label>{t('radar.cameHomeFrom')}</Label>
        <Chips options={CAME_HOME_FROM} value={homeFrom} onChange={setHomeFrom} labels={Object.fromEntries(CAME_HOME_FROM.map((f) => [f, t(`radar.fromLabel.${f}`)]))} />
        <Label>{t('radar.cameHomeDay')}</Label>
        <DateTimeField value={homeDay} onChange={setHomeDay} label={t('radar.cameHomeDay')} />
        <Small>{t('radar.cameHomeWhy', { name: lovedName })}</Small>
        <Button icon="home" title={t('radar.cameHomeSave')} disabled={!homeFrom} onPress={() => {
          if (!homeFrom) return;
          update((s) => ({ ...s, cameHome: { from: homeFrom, day: dayKey(homeDay), by: me.id } }));
          setHomeOpen(false);
        }} />
        {state.cameHome ? <Small>{t('radar.cameHomeLast', { from: t(`radar.fromLabel.${state.cameHome.from}`), day: fmtDay(state.cameHome.day) })}</Small> : null}
      </Sheet>

      <Sheet visible={dateOpen} onClose={() => setDateOpen(false)} title={t('radar.addDate')}>
        <Field label={t('radar.dateLabel')} placeholder={t('radar.datePlaceholder', { name: lovedName })} value={dateLabel} onChangeText={(v) => { setDateLabel(v); setDateNote(null); }} maxLength={80} />
        <DateTimeField value={dateDay} onChange={(d) => { setDateDay(d); setDateNote(null); }} label={t('radar.addDate')} />
        <Row>
          <Body style={{ flex: 1 }}>{t('radar.yearly')}</Body>
          <Switch value={yearly} onValueChange={(v) => { setYearly(v); setDateNote(null); }} accessibilityLabel={t('radar.yearly')} />
        </Row>
        {/* Past one-off dates don't count toward the most a family keeps: they are dropped with this save. */}
        <Button icon="calendar" title={t('radar.dateSave')} disabled={!dateLabel.trim() || datesFull} onPress={once(() => {
          const add = { id: uid(), day: dayKey(dateDay), label: clip(dateLabel.trim(), 80), yearly };
          // Saved already (the same words on the same day): a second tap, or one added before that isn't due yet.
          const { result } = addRiskDate(state.riskDates, add);
          if (result !== 'added') return setDateNote(result);
          update((s) => {
            const next = addRiskDate(s.riskDates, add);
            return next.result === 'added' ? { ...s, riskDates: next.dates } : s;
          });
          setDateNote(null);
          setDateOpen(false);
        })} />
        {datesFull || dateNote === 'full' ? <Small style={{ color: colors.coralDeep }}>{t('radar.datesFull', { max: MAX_RISK_DATES })}</Small> : dateNote ? <Small style={{ color: colors.coralDeep }}>{t(dateNote === 'past' ? 'radar.datePast' : 'radar.dateDuplicate')}</Small> : null}
      </Sheet>
    </Screen>
  );
}

const styles = StyleSheet.create({
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  chip: { maxWidth: '100%', paddingHorizontal: space(3), paddingVertical: space(2), borderRadius: radius.pill, borderWidth: 1.5, borderColor: colors.line, backgroundColor: colors.card },
  chipText: { fontSize: 14, fontWeight: '600', color: colors.ink },
  count: { width: 30, height: 30, borderRadius: 15, alignItems: 'center', justifyContent: 'center' },
});
