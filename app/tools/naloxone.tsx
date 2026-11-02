import { Ionicons } from '@expo/vector-icons';
import { Stack } from 'expo-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Linking, Pressable, StyleSheet, Switch, Text, View } from 'react-native';
import { callNumber } from '@/components/callNumber';
import { DateTimeField } from '@/components/DateTimeField';
import { KIT_STATUS_COLOR, OverdoseSteps } from '@/components/safety/SafetyBits';
import { useTogether } from '@/components/together/useTogether';
import { ConfirmButton } from '@/components/ConfirmButton';
import { Avatar, Body, Button, Card, Chips, Field, H2, Intro, Label, MemberPicker, Pill, Row, Screen, Section, Sheet, Small } from '@/components/ui';
import { NALOXONE_NATIONAL, NALOXONE_STATES, nextDistroFor, RESOURCES_VERIFIED_ON, STATE_CODES, type ResourceLink } from '@/data/naloxone';
import { addDays, dayKey, fmtDay, parseDay } from '@/lib/dates';
import { friendlyError } from '@/lib/errors';
import { uid } from '@/lib/id';
import { clip } from '@/lib/limits';
import { kitStatus, lowerTolerance, naloxoneReadiness } from '@/lib/safety';
import { useFamily } from '@/store/FamilyStore';
import { colors, radius, space } from '@/theme';
import type { NaloxoneKit } from '@/types';
import { ChoicePressable } from '@/components/ChoicePressable';

const KINDS: NaloxoneKit['kind'][] = ['nasal', 'injection', 'other'];
const QUIZ = ['first', 'how', 'second', 'stay', 'safe'] as const;
const list = (v: unknown): string[] => (Array.isArray(v) ? (v as string[]) : []);

function LinkRow({ link, icon, sub }: { link: ResourceLink; icon: React.ComponentProps<typeof Ionicons>['name']; sub?: string }) {
  return (
    <Pressable accessibilityRole="link" onPress={() => Linking.openURL(link.url)} style={styles.link}>
      <Ionicons name={icon} size={20} color={colors.bridge} />
      <View style={{ flex: 1, gap: 2 }}>
        <Text style={styles.linkTitle}>{link.name}</Text>
        {sub ? <Small>{sub}</Small> : null}
      </View>
      <Ionicons name="open-outline" size={16} color={colors.muted} />
    </Pressable>
  );
}

/** Overdose ready: where the naloxone is, who has practiced, and how to get it in your state. */
export default function Naloxone() {
  const { t } = useTranslation('safety');
  const { state, me, member, update, save } = useFamily();
  const { loved, lovedName } = useTogether();
  // The kit is for the loved one: only they read its warnings as "you" (not a second person in recovery).
  const self = !!loved && me.id === loved.id;
  const [edit, setEdit] = useState<NaloxoneKit | null>(null);
  const [holder, setHolder] = useState('');
  const [where, setWhere] = useState('');
  const [expires, setExpires] = useState(addDays(new Date(), 365));
  const [noDate, setNoDate] = useState(false);
  const [kind, setKind] = useState<NaloxoneKit['kind']>('nasal');
  const [quiz, setQuiz] = useState(false);
  const [answers, setAnswers] = useState<Record<string, number>>({});
  const [viewState, setViewState] = useState<string | null>(null);
  const [picker, setPicker] = useState(false);

  const ready = naloxoneReadiness(state);
  const low = lowerTolerance(state);
  const iTrained = state.training.some((x) => x.memberId === me.id && x.kind === 'naloxone');
  const shown = viewState ?? state.homeState ?? null;
  const res = shown ? NALOXONE_STATES[shown] : undefined;
  // NEXT Distro mails free naloxone through local partners in every state; skip it when it's already the state's free program.
  const ndUrl = shown ? nextDistroFor(shown) : null;
  const nd: ResourceLink | null = res?.free?.url.includes('nextdistro.org') ? null : ndUrl ? { name: 'NEXT Distro', url: ndUrl } : NALOXONE_NATIONAL.nextDistro;

  const openKit = (k: NaloxoneKit | null) => {
    setEdit(k ?? { id: '', location: '', kind: 'nasal', createdAt: '' });
    setHolder(k?.holderId ?? me.id);
    setWhere(k?.location ?? '');
    setExpires(k?.expiresOn ? parseDay(k.expiresOn) : addDays(new Date(), 365));
    setNoDate(!!k && !k.expiresOn);
    setKind(k?.kind ?? 'nasal');
  };
  // Saving a kit waits for the store: a refused one keeps the sheet and what was entered, with the reason.
  const [kitSaving, setKitSaving] = useState(false);
  const [kitErr, setKitErr] = useState<string | null>(null);
  const saveKit = async () => {
    if (!edit || kitSaving) return;
    const kit: NaloxoneKit = {
      id: edit.id || uid(),
      holderId: holder || undefined,
      location: clip(where.trim(), 200),
      expiresOn: noDate ? undefined : dayKey(expires),
      kind,
      createdBy: edit.createdBy ?? me.id,
      createdAt: edit.createdAt || new Date().toISOString(),
    };
    setKitSaving(true);
    setKitErr(null);
    // An edit of a kit removed on another device saves nothing: the sheet stays open with the edit and says so.
    let gone = false;
    const refused = await save((s) => {
      gone = !!edit.id && !s.naloxoneKits.some((k) => k.id === edit.id);
      if (gone) return s;
      return { ...s, naloxoneKits: edit.id ? s.naloxoneKits.map((k) => (k.id === edit.id ? kit : k)) : [...s.naloxoneKits, kit] };
    });
    setKitSaving(false);
    if (refused) return setKitErr(friendlyError(refused));
    if (gone) return setKitErr(t('common:errors.changedElsewhere'));
    setEdit(null);
  };
  const removeKit = (id: string) => update((s) => ({ ...s, naloxoneKits: s.naloxoneKits.filter((k) => k.id !== id) }));

  const correct = (q: string) => answers[q] === 0;
  const done = QUIZ.every((q) => answers[q] !== undefined);
  const allRight = QUIZ.every(correct);
  const finishQuiz = () => {
    if (allRight && !iTrained) update((s) => ({ ...s, training: [...s.training, { memberId: me.id, kind: 'naloxone', doneAt: new Date().toISOString() }] }));
    setQuiz(false);
    setAnswers({});
  };

  return (
    <Screen>
      <Stack.Screen options={{ title: t('naloxone.title') }} />
      <Intro icon="medkit" color={colors.sage}>{t('naloxone.intro')}</Intro>

      {low ? (
        <Card tint={colors.coralSoft} style={{ gap: space(2) }}>
          <Row>
            <Ionicons name="alert-circle" size={22} color={colors.coral} />
            {/* The person in recovery reads it about themselves. */}
            <H2 style={{ flex: 1, color: colors.coralDeep, fontSize: 17 }}>{t(self ? 'naloxone.lowTitleSelf' : 'naloxone.lowTitle', { name: lovedName })}</H2>
          </Row>
          <Body>{t(`${low.reason === 'cameHome' ? 'naloxone.lowCameHome' : 'naloxone.lowRelapse'}${self ? 'Self' : ''}`, { name: lovedName })}</Body>
        </Card>
      ) : null}

      <Section title={t('naloxone.whereTitle')} action={<Button small kind="ghost" icon="add" title={t('naloxone.add')} onPress={() => openKit(null)} />}>
        {state.naloxoneKits.length ? (
          <Card style={{ gap: space(3) }}>
            {state.naloxoneKits.map((k) => {
              const status = kitStatus(k);
              const h = k.holderId ? member(k.holderId) : undefined;
              const where = k.location || t('naloxone.noLocation');
              const who = [h ? t('naloxone.heldBy', { name: h.name }) : t('naloxone.noHolder'), t(`naloxone.kinds.${k.kind}`)].join(' · ');
              const statusText = status === 'noDate' ? t('naloxone.status.noDate') : t(`naloxone.status.${status}`, { day: fmtDay(k.expiresOn!) });
              return (
                <Row key={k.id} style={{ alignItems: 'flex-start' }}>
                  {h ? <Avatar member={h} size={28} /> : <Ionicons name="location" size={24} color={colors.sage} />}
                  {/* A screen reader reads the kit itself (where, who, type, status); "Edit kit" is what a tap does. */}
                  <Pressable style={{ flex: 1, gap: 3 }} onPress={() => openKit(k)} accessibilityRole="button" accessibilityLabel={[where, who, statusText].join(', ')} accessibilityHint={t('naloxone.edit')}>
                    <Body style={{ fontWeight: '700' }}>{where}</Body>
                    <Small>{who}</Small>
                    <View style={{ flexDirection: 'row' }}>
                      <Pill text={statusText} color={KIT_STATUS_COLOR[status]} />
                    </View>
                  </Pressable>
                  <ConfirmButton icon="trash-outline" title={t('common:actions.remove')} message={t('naloxone.removeConfirm', { where: k.location || t('naloxone.noLocation') })} onConfirm={() => removeKit(k.id)} />
                </Row>
              );
            })}
            {ready.attention.length ? <Small style={{ color: colors.coralDeep }}>{t('naloxone.replaceTip')}</Small> : null}
          </Card>
        ) : (
          <Card style={{ gap: space(2) }}>
            <Body>{t('naloxone.noneYet')}</Body>
            <Button icon="add-circle" title={t('naloxone.addFirst')} onPress={() => openKit(null)} />
          </Card>
        )}
      </Section>

      <Section title={t('naloxone.readyTitle')}>
        <Card style={{ gap: space(2.5) }}>
          <Body>{t('naloxone.trained', { count: ready.trained.length, total: ready.people.length })}</Body>
          <Row style={{ flexWrap: 'wrap', gap: 6 }}>
            {ready.people.map((m) => (
              <View key={m.id} style={{ opacity: ready.trained.some((x) => x.id === m.id) ? 1 : 0.35 }}>
                <Avatar member={m} size={30} />
              </View>
            ))}
          </Row>
          {quiz ? null : <Button icon="school" kind={iTrained ? 'secondary' : 'primary'} title={iTrained ? t('naloxone.practiceAgain') : t('naloxone.practice')} onPress={() => { setAnswers({}); setQuiz(true); }} />}
        </Card>
      </Section>

      {quiz ? (
        <Section title={t('naloxone.quizTitle')}>
          <View style={{ gap: space(3) }}>
            {QUIZ.map((q, i) => {
              const opts = list(t(`naloxone.quiz.${q}.options`, { returnObjects: true }));
              const picked = answers[q];
              // The first option in the strings is the right one; show them in a different order per question.
              const shift = opts.length ? (i * 2 + 1) % opts.length : 0;
              const order = opts.map((_, j) => (j + shift) % opts.length);
              return (
                <Card key={q} style={{ gap: space(2) }}>
                  <Body style={{ fontWeight: '700' }}>{i + 1}. {t(`naloxone.quiz.${q}.q`)}</Body>
                  {order.map((j) => {
                    const o = opts[j];
                    const on = picked === j;
                    const color = picked === undefined ? colors.line : j === 0 ? colors.sage : on ? colors.coral : colors.line;
                    return (
                      <ChoicePressable key={j} accessibilityRole="radio" aria-checked={on} disabled={picked !== undefined} onPress={() => setAnswers((a) => ({ ...a, [q]: j }))} style={[styles.option, { borderColor: color, backgroundColor: picked !== undefined && j === 0 ? colors.sageSoft : on ? colors.coralSoft : colors.card }]}>
                        <Text style={styles.optionText}>{o}</Text>
                      </ChoicePressable>
                    );
                  })}
                  {picked !== undefined ? <Small style={{ color: colors.ink }}>{t(`naloxone.quiz.${q}.why`)}</Small> : null}
                </Card>
              );
            })}
            {done ? (
              <Card tint={allRight ? colors.sageSoft : colors.sunriseSoft} style={{ gap: space(2) }}>
                <Body style={{ fontWeight: '700' }}>{allRight ? t('naloxone.quizPass') : t('naloxone.quizRetry')}</Body>
                <Button icon={allRight ? 'checkmark-circle' : 'refresh'} title={allRight ? t('naloxone.quizDone') : t('naloxone.quizAgain')} onPress={allRight ? finishQuiz : () => setAnswers({})} />
              </Card>
            ) : null}
          </View>
        </Section>
      ) : null}

      <OverdoseSteps />

      <Section title={shown && res ? t('naloxone.getIn', { state: res.name }) : t('naloxone.getTitle')}>
        <View style={{ gap: space(2.5) }}>
          <Card style={{ gap: space(2) }}>
            <Row>
              <Ionicons name="storefront" size={20} color={colors.bridge} />
              <H2 style={{ flex: 1, fontSize: 16 }}>{t('naloxone.pharmacyTitle')}</H2>
            </Row>
            <Body>{t('naloxone.pharmacy')}</Body>
            {NALOXONE_NATIONAL.fdaOtc ? <LinkRow link={NALOXONE_NATIONAL.fdaOtc} icon="information-circle" sub={t('naloxone.fdaSub')} /> : null}
          </Card>

          {res ? (
            <Card style={{ gap: space(2) }}>
              <H2 style={{ fontSize: 16 }}>{t('naloxone.stateTitle', { state: res.name })}</H2>
              {res.free ? <LinkRow link={res.free} icon="gift" sub={t('naloxone.freeSub')} /> : null}
              {res.finder ? <LinkRow link={res.finder} icon="map" sub={t('naloxone.finderSub')} /> : null}
              {res.healthDept ? <LinkRow link={res.healthDept} icon="business" sub={t('naloxone.healthSub')} /> : null}
              {!res.free && !res.finder && !res.healthDept ? <Small>{t('naloxone.noStateLinks')}</Small> : null}
            </Card>
          ) : (
            <Card tint={colors.bridgeSoft} style={{ gap: space(2) }}>
              <Body>{t('naloxone.pickState')}</Body>
              <Button small icon="location" title={t('naloxone.chooseState')} onPress={() => setPicker(true)} />
            </Card>
          )}

          {nd || NALOXONE_NATIONAL.samhsaHelpline ? (
            <Card style={{ gap: space(2) }}>
              <H2 style={{ fontSize: 16 }}>{t('naloxone.nationalTitle')}</H2>
              {nd ? <LinkRow link={nd} icon="mail" sub={t('naloxone.nextDistroSub')} /> : null}
              {NALOXONE_NATIONAL.samhsaNaloxone ? <LinkRow link={NALOXONE_NATIONAL.samhsaNaloxone} icon="book" sub={t('naloxone.samhsaSub')} /> : null}
              <Pressable accessibilityRole="button" onPress={() => callNumber('18006624357')} style={styles.link}>
                <Ionicons name="call" size={20} color={colors.bridge} />
                <View style={{ flex: 1 }}>
                  <Text style={styles.linkTitle}>{t('naloxone.helpline')}</Text>
                  <Small>{t('naloxone.helplineSub')}</Small>
                </View>
              </Pressable>
              {NALOXONE_NATIONAL.training ? <LinkRow link={NALOXONE_NATIONAL.training} icon="play-circle" sub={t('naloxone.trainingSub')} /> : null}
            </Card>
          ) : null}

          <Row style={{ gap: space(2) }}>
            {shown ? <Button small kind="secondary" icon="swap-horizontal" title={t('naloxone.otherState')} onPress={() => setPicker(true)} style={{ flex: 1 }} /> : null}
            {shown && shown !== state.homeState ? <Button small icon="home" title={t('naloxone.setHome')} onPress={() => { update((s) => ({ ...s, homeState: shown })); setViewState(null); }} style={{ flex: 1 }} /> : null}
          </Row>
          {shown && shown !== state.homeState && state.homeState ? <Button small kind="ghost" icon="arrow-undo" title={t('naloxone.backHome', { state: NALOXONE_STATES[state.homeState]?.name ?? state.homeState })} onPress={() => setViewState(null)} /> : null}
        </View>
      </Section>

      <Section title={t('naloxone.lawTitle')}>
        <Card style={{ gap: space(2) }}>
          <Body>{t('naloxone.law')}</Body>
          {NALOXONE_NATIONAL.goodSamaritan ? <LinkRow link={NALOXONE_NATIONAL.goodSamaritan} icon="scale" sub={t('naloxone.lawSub')} /> : null}
        </Card>
      </Section>

      <Section title={t('naloxone.factsTitle')}>
        <Card style={{ gap: space(2) }}>
          {list(t('naloxone.facts', { returnObjects: true })).map((f, i) => (
            <Row key={i} style={{ alignItems: 'flex-start' }}>
              <Ionicons name="information-circle" size={18} color={colors.bridge} style={{ marginTop: 1 }} />
              <Body style={{ flex: 1 }}>{f}</Body>
            </Row>
          ))}
        </Card>
      </Section>

      <Small>{RESOURCES_VERIFIED_ON ? t('naloxone.verified', { day: fmtDay(RESOURCES_VERIFIED_ON) }) : t('naloxone.verifiedNoDate')}</Small>

      <Sheet visible={edit !== null} onClose={() => { setEdit(null); setKitErr(null); }} title={edit?.id ? t('naloxone.edit') : t('naloxone.add')}>
        <Label>{t('naloxone.holder')}</Label>
        <MemberPicker value={holder} onChange={setHolder} />
        <Button small kind="ghost" title={t('naloxone.sharedSpot')} onPress={() => setHolder('')} />
        <Field label={t('naloxone.where')} placeholder={t('naloxone.wherePlaceholder')} value={where} onChangeText={setWhere} maxLength={200} />
        <Label>{t('naloxone.kind')}</Label>
        <Chips options={KINDS} value={kind} onChange={setKind} labels={Object.fromEntries(KINDS.map((k) => [k, t(`naloxone.kinds.${k}`)]))} />
        <Label>{t('naloxone.expires')}</Label>
        {noDate ? null : <DateTimeField value={expires} onChange={setExpires} label={t('naloxone.expires')} />}
        <Row>
          <Body style={{ flex: 1 }}>{t('naloxone.noDateToggle')}</Body>
          <Switch value={noDate} onValueChange={setNoDate} accessibilityLabel={t('naloxone.noDateToggle')} />
        </Row>
        <Small>{t('naloxone.expiresTip')}</Small>
        {kitErr ? <Small style={{ color: colors.coralDeep }}>{kitErr}</Small> : null}
        <Button icon="checkmark" title={kitSaving ? t('common:actions.oneMoment') : t('common:actions.save')} disabled={!where.trim() || kitSaving} onPress={saveKit} />
      </Sheet>

      <Sheet visible={picker} onClose={() => setPicker(false)} title={t('naloxone.chooseState')}>
        {STATE_CODES.length ? (
          <View style={styles.states}>
            {STATE_CODES.map((code) => (
              <Pressable key={code} accessibilityRole="button" onPress={() => { if (!state.homeState) update((s) => ({ ...s, homeState: code })); else setViewState(code); setPicker(false); }} style={[styles.stateBtn, code === shown && { borderColor: colors.bridge, backgroundColor: colors.bridgeSoft }]}>
                <Text style={styles.stateText}>{NALOXONE_STATES[code].name}</Text>
              </Pressable>
            ))}
          </View>
        ) : <Small>{t('naloxone.noStates')}</Small>}
      </Sheet>
    </Screen>
  );
}

const styles = StyleSheet.create({
  link: { flexDirection: 'row', alignItems: 'center', gap: space(3), paddingVertical: space(2) },
  linkTitle: { fontSize: 15, fontWeight: '700', color: colors.bridgeDeep },
  option: { padding: space(3), borderRadius: radius.md, borderWidth: 1.5 },
  optionText: { fontSize: 15, color: colors.ink },
  states: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  stateBtn: { paddingHorizontal: space(3), paddingVertical: space(2), borderRadius: radius.pill, borderWidth: 1.5, borderColor: colors.line, backgroundColor: colors.card },
  stateText: { fontSize: 14, fontWeight: '600', color: colors.ink },
});
