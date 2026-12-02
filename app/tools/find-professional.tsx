import { Ionicons } from '@expo/vector-icons';
import { ReportReview } from '@/components/directory/ReportReview';
import { Stack, router, useFocusEffect } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, View } from 'react-native';
import { callNumber } from '@/components/callNumber';
import { ConfirmButton } from '@/components/ConfirmButton';
import { RateProfessionals, Stars } from '@/components/directory/RateProfessionals';
import { StatePicker } from '@/components/directory/StatePicker';
import { Body, Button, Card, Chips, Empty, Field, H2, Intro, Label, MultiChips, Pill, Row, Screen, Section, Sheet, Small } from '@/components/ui';
import { useBusy } from '@/components/useBusy';
import { fmtWhen } from '@/lib/dates';
import {
  familyRequests,
  helpForStage,
  listingReviews,
  REGULATED_ROLES,
  searchDirectory,
  sendRequest,
  STAGES,
  withdrawRequest,
  type DirectoryAnswers,
  type DirectoryListing,
  type DirectoryRequest,
  type DirectoryReview,
  type HelpKind,
  type LovedOneStage,
  type UsState,
} from '@/lib/directory';
import { friendlyError } from '@/lib/errors';
import { isFamilyHelper } from '@/data/tools';
import { moderate, type ModerationReason } from '@/lib/moderation';
import { orgName } from '@/lib/orgName';
import { isLinkLive } from '@/store/careMap';
import { useFamily } from '@/store/FamilyStore';
import { useCare } from '@/store/useCare';
import { colors, radius, space } from '@/theme';

/** The questionnaire after the safety question. */
const STEPS = ['stage', 'help', 'state', 'prefs'] as const;
type Step = 'safety' | 'danger' | (typeof STEPS)[number] | 'results';
export const PREFS = ['telehealth', 'inPerson', 'spanish', 'insurance'] as const;
export type Pref = (typeof PREFS)[number];
export const MESSAGE_MAX = 1000;

/** Insurance is a question only for therapy and counseling (coaching and interventions aren't billed to it). */
export const insuranceApplies = (help: readonly HelpKind[]) => help.includes('therapy') || help.includes('counseling');
export const prefOptions = (help: readonly HelpKind[]): Pref[] => PREFS.filter((p) => p !== 'insurance' || insuranceApplies(help));

/**
 * What the respect filter would refuse in a message to a professional (the server checks the same words in
 * send_directory_request): said here, under the message, before anything is sent. [] when it would go through.
 */
export const flaggedInMessage = (message: string): ModerationReason[] => {
  const r = moderate(message);
  return r.level === 'block' ? r.reasons : [];
};

/**
 * The answers to search with, or null while one is missing. The kinds of help are always the ones offered for the
 * stage: a family whose loved one is in treatment or early recovery is never sent looking for other treatment (the
 * server holds the same rule), even after going back and changing the stage.
 */
export function buildAnswers(d: { stage: LovedOneStage | null; help: readonly HelpKind[]; usState: UsState | null; prefs: readonly Pref[] }): DirectoryAnswers | null {
  if (!d.stage || !d.usState) return null;
  const allowed = helpForStage(d.stage);
  const help = d.help.filter((h) => allowed.includes(h));
  if (!help.length) return null;
  return {
    stage: d.stage,
    help,
    state: d.usState,
    telehealth: d.prefs.includes('telehealth'),
    inPerson: d.prefs.includes('inPerson'),
    spanish: d.prefs.includes('spanish'),
    insurance: insuranceApplies(help) && d.prefs.includes('insurance'),
  };
}

/** Find a professional: a few questions (safety first), then listings that fit, requests for help and their answers. */
export default function FindProfessional() {
  const { t, i18n } = useTranslation('directory');
  const { state, mode, me } = useFamily();
  const { care, canDecide } = useCare();
  const familyId = state.familyId;
  const live = mode === 'synced' && !!familyId;
  const demo = mode === 'demo';

  const [step, setStep] = useState<Step>('safety');
  const [stage, setStage] = useState<LovedOneStage | null>(null);
  const [help, setHelp] = useState<HelpKind[]>([]);
  const [usState, setUsState] = useState<UsState | null>(null);
  const [prefs, setPrefs] = useState<Pref[]>(() => (String(i18n?.language ?? '').startsWith('es') ? ['spanish'] : []));

  // The search: the answers it ran with (a request carries those), what came back, and the latest one only.
  const [searched, setSearched] = useState<DirectoryAnswers | null>(null);
  const [results, setResults] = useState<DirectoryListing[] | null>(null);
  const [searchErr, setSearchErr] = useState<string | null>(null);
  const search = useBusy();
  const searchN = useRef(0);

  // Names of the professionals this screen has shown, for the requests list (a request carries only ids).
  const known = useRef(new Map<string, { name: string; orgName: string }>());

  const [requests, setRequests] = useState<DirectoryRequest[]>([]);
  const [reqErr, setReqErr] = useState<string | null>(null);
  const reqN = useRef(0);

  const [askFor, setAskFor] = useState<DirectoryListing | null>(null);
  const [message, setMessage] = useState('');
  const [sendErr, setSendErr] = useState<string | null>(null);
  const [sentNote, setSentNote] = useState<string | null>(null);
  const send = useBusy();

  const [reviewsFor, setReviewsFor] = useState<DirectoryListing | null>(null);
  const [reviews, setReviews] = useState<DirectoryReview[] | null>(null);
  const [reviewsErr, setReviewsErr] = useState<string | null>(null);
  const reviewsN = useRef(0);

  const loadRequests = async () => {
    if (!live || !familyId) return;
    const n = ++reqN.current;
    try {
      const r = await familyRequests(familyId);
      if (n !== reqN.current) return;
      setRequests(r);
      setReqErr(null);
    } catch (e) {
      if (n === reqN.current) setReqErr(e instanceof Error ? e.message : friendlyError(null));
    }
  };
  // Answers can arrive while the family is elsewhere: read again each time the screen is opened.
  useFocusEffect(
    useCallback(() => {
      if (live) void loadRequests();
      else setRequests([]);
    }, [live, familyId]), // eslint-disable-line react-hooks/exhaustive-deps
  );

  const pickStage = (s: LovedOneStage) => {
    setStage(s);
    const allowed = helpForStage(s);
    setHelp((h) => h.filter((x) => allowed.includes(x)));
  };
  const toggleHelp = (h: HelpKind) => setHelp((v) => (v.includes(h) ? v.filter((x) => x !== h) : [...v, h]));
  const togglePref = (p: Pref) => setPrefs((v) => (v.includes(p) ? v.filter((x) => x !== p) : [...v, p]));

  const runSearch = () =>
    search.guard(async () => {
      const answers = buildAnswers({ stage, help, usState, prefs });
      if (!answers) return;
      setStep('results');
      setSearched(answers);
      setSearchErr(null);
      setSentNote(null);
      if (!live) {
        setResults(null);
        return;
      }
      const n = ++searchN.current;
      try {
        const found = await searchDirectory(answers);
        if (n !== searchN.current) return;
        for (const l of found) known.current.set(l.staffId, { name: l.name, orgName: l.orgName });
        setResults(found);
      } catch (e) {
        if (n !== searchN.current) return;
        setResults(null);
        setSearchErr(e instanceof Error ? e.message : friendlyError(null));
      }
    });

  const openAsk = (l: DirectoryListing) => {
    setAskFor(l);
    setMessage('');
    setSendErr(null);
  };
  const doSend = () =>
    send.guard(async () => {
      if (!askFor || !searched || !familyId) return;
      setSendErr(null);
      // The respect filter reads the message on the server too: say which words here, with the message still in the box.
      const flagged = flaggedInMessage(message);
      if (flagged.length) return setSendErr(t('ask.flagged', { reasons: flagged.map((r) => t(`moderation:reasons.${r}`)).join(' · ') }));
      try {
        await sendRequest(familyId, askFor.staffId, searched, message.trim().slice(0, MESSAGE_MAX));
        setSentNote(t('ask.sent', { name: askFor.name }));
        setAskFor(null);
        setMessage('');
        await loadRequests();
      } catch (e) {
        // The server says why (three requests waiting, already asked, no longer available for this state).
        setSendErr(e instanceof Error ? e.message : friendlyError(null));
      }
    });

  const openReviews = async (l: DirectoryListing) => {
    const n = ++reviewsN.current;
    setReviewsFor(l);
    setReviews(null);
    setReviewsErr(null);
    try {
      const r = await listingReviews(l.staffId);
      if (n === reviewsN.current) setReviews(r);
    } catch (e) {
      if (n === reviewsN.current) setReviewsErr(e instanceof Error ? e.message : friendlyError(null));
    }
  };

  const withdraw = async (id: string) => {
    setReqErr(null);
    try {
      await withdrawRequest(id);
    } catch (e) {
      setReqErr(e instanceof Error ? e.message : friendlyError(null));
    }
    await loadRequests();
  };

  const connectedTo = (orgId: string) => care.links.some((l) => l.orgId === orgId && l.kind !== 'crisis' && isLinkLive(l));
  const nameOf = (r: DirectoryRequest) => r.proName || known.current.get(r.staffId)?.name || care.staff.find((s) => s.id === r.staffId)?.name || null;
  const practiceOf = (r: DirectoryRequest) => r.orgName || known.current.get(r.staffId)?.orgName || orgName(care.orgs.find((o) => o.id === r.orgId)) || null;
  // Waiting for an answer, or accepted and still current (connected now, or accepted in the last 30 days): no second
  // request to the same person. After care with them ended, the family can ask again (after a no the server waits 30 days).
  const pendingTo = (staffId: string) =>
    requests.find((r) => r.staffId === staffId && (r.status === 'sent' || (r.status === 'accepted' && (connectedTo(r.orgId) || Date.now() - Date.parse(r.answeredAt ?? r.createdAt) < 30 * 864e5))));
  const liveOrgIds = care.links.filter((l) => l.kind !== 'crisis' && isLinkLive(l)).map((l) => l.orgId);

  const stepNo = (s: Step) => STEPS.indexOf(s as (typeof STEPS)[number]) + 1;
  const offered = stage ? helpForStage(stage) : [];
  const familyOnly = stage === 'in_treatment' || stage === 'early_recovery';
  const ready = buildAnswers({ stage, help, usState, prefs });

  // The questionnaire is about a loved one: the person in recovery is pointed to their own care instead. A professional
  // the family added as a member isn't one of its helpers either (the server refuses their request and hides the
  // family's): they're told so here, not after filling everything in.
  if (me && !isFamilyHelper(me.role)) {
    return (
      <Screen>
        <Stack.Screen options={{ title: t('title') }} />
        <Intro icon="people">{t(me.role === 'recovery' ? 'recoveryRole' : 'errors.helpersOnly')}</Intro>
        <Button kind="secondary" icon="medkit" title={t('trust.crisis')} onPress={() => router.push('/tools/crisis')} />
      </Screen>
    );
  }

  const nav = (back: Step | null, next: Step | null, canNext = true, nextTitle?: string, onNext?: () => void) => (
    <Row style={{ flexWrap: 'wrap', gap: 8 }}>
      {next || onNext ? <Button icon="arrow-forward" title={nextTitle ?? t('next')} disabled={!canNext} onPress={onNext ?? (() => next && setStep(next))} /> : null}
      {back ? <Button kind="ghost" title={t('back')} onPress={() => setStep(back)} /> : null}
    </Row>
  );

  return (
    <Screen>
      <Stack.Screen options={{ title: t('title') }} />
      <Intro icon="compass" color={colors.bridge}>
        {t('intro')}
      </Intro>

      {live && requests.length ? (
        <Section title={t('requests.title')}>
          {requests.map((r) => (
            <RequestCard
              key={r.id}
              r={r}
              name={nameOf(r)}
              practice={practiceOf(r)}
              connected={connectedTo(r.orgId)}
              canConnect={canDecide}
              onWithdraw={() => withdraw(r.id)}
              mine={(!!me && r.memberId === me.id) || canDecide}
            />
          ))}
          {reqErr ? <Small style={{ color: colors.coralDeep }}>{reqErr}</Small> : null}
        </Section>
      ) : reqErr ? (
        <Small style={{ color: colors.coralDeep }}>{reqErr}</Small>
      ) : null}

      {step === 'safety' ? (
        <Card style={{ gap: space(3) }}>
          <H2>{t('safety.question')}</H2>
          <Row style={{ flexWrap: 'wrap', gap: 8 }}>
            <Button kind="danger" icon="warning" title={t('safety.yes')} onPress={() => setStep('danger')} />
            <Button kind="secondary" title={t('safety.no')} onPress={() => setStep('stage')} />
          </Row>
        </Card>
      ) : null}

      {step === 'danger' ? (
        <Card tint={colors.coralSoft} style={{ gap: space(3) }}>
          <Row style={{ alignItems: 'flex-start' }}>
            <Ionicons name="warning" size={22} color={colors.coral} />
            <View style={{ flex: 1, gap: 4 }}>
              <Body style={{ fontWeight: '800', color: colors.coralDeep }}>{t('safety.dangerTitle')}</Body>
              <Small style={{ color: colors.ink }}>{t('safety.dangerBody')}</Small>
            </View>
          </Row>
          <Button kind="danger" icon="call" title={t('safety.call911')} onPress={() => callNumber('tel:911')} />
          <Button kind="danger" icon="chatbubble-ellipses" title={t('safety.call988')} onPress={() => callNumber('tel:988')} />
          <Button kind="secondary" icon="medkit" title={t('safety.openCrisis')} onPress={() => router.push('/tools/crisis')} />
          <Button kind="ghost" title={t('safety.safeNow')} onPress={() => setStep('safety')} />
        </Card>
      ) : null}

      {step === 'stage' ? (
        <Card style={{ gap: space(3) }}>
          <Label>{t('stepOf', { step: stepNo('stage'), total: STEPS.length })}</Label>
          <H2>{t('stage.question')}</H2>
          <Chips options={STAGES} value={stage} onChange={pickStage} labels={Object.fromEntries(STAGES.map((s) => [s, t(`stage.${s}`)]))} />
          {nav('safety', 'help', !!stage)}
        </Card>
      ) : null}

      {step === 'help' ? (
        <Card style={{ gap: space(3) }}>
          <Label>{t('stepOf', { step: stepNo('help'), total: STEPS.length })}</Label>
          <H2>{t('help.question')}</H2>
          {familyOnly ? (
            <Card tint={colors.bridgeSoft} style={{ gap: 4 }}>
              <Body style={{ fontWeight: '700' }}>{t('help.familyOnlyTitle')}</Body>
              <Small style={{ color: colors.ink }}>{t('help.familyOnly')}</Small>
            </Card>
          ) : null}
          <Small>{t('help.pickAny')}</Small>
          <MultiChips options={offered} values={help.filter((h) => offered.includes(h))} onToggle={toggleHelp} labels={Object.fromEntries(offered.map((h) => [h, t(`help.${h}`)]))} />
          {offered.map((h) => (
            <Small key={h}>
              <Small style={{ fontWeight: '700', color: colors.ink }}>{t(`help.${h}`)}: </Small>
              {t(`help.about.${h}`)}
            </Small>
          ))}
          {nav('stage', 'state', help.some((h) => offered.includes(h)))}
        </Card>
      ) : null}

      {step === 'state' ? (
        <Card style={{ gap: space(3) }}>
          <Label>{t('stepOf', { step: stepNo('state'), total: STEPS.length })}</Label>
          <H2>{t('state.question')}</H2>
          <Small>{t('state.why')}</Small>
          <StatePicker value={usState} onChange={setUsState} />
          {nav('help', 'prefs', !!usState)}
        </Card>
      ) : null}

      {step === 'prefs' ? (
        <Card style={{ gap: space(3) }}>
          <Label>{t('stepOf', { step: stepNo('prefs'), total: STEPS.length })}</Label>
          <H2>{t('prefs.question')}</H2>
          <Small>{t('prefs.hint')}</Small>
          <MultiChips options={prefOptions(help)} values={prefs.filter((p) => prefOptions(help).includes(p))} onToggle={togglePref} labels={Object.fromEntries(PREFS.map((p) => [p, t(`prefs.${p}`)]))} />
          {nav('state', null, !!ready && !search.busy, search.busy ? t('searching') : t('search'), runSearch)}
        </Card>
      ) : null}

      {step === 'results' ? (
        <>
          <Card tint={colors.bridgeSoft} style={{ gap: space(2) }}>
            <Row style={{ alignItems: 'flex-start' }}>
              <Ionicons name="shield-checkmark" size={18} color={colors.bridge} style={{ marginTop: 2 }} />
              <View style={{ flex: 1, gap: space(2) }}>
                <Small style={{ color: colors.ink }}>{t('trust.noKickbacks')}</Small>
                <Small style={{ color: colors.ink }}>{t('trust.order')}</Small>
                {searched && (searched.stage === 'in_treatment' || searched.stage === 'early_recovery') ? <Small style={{ color: colors.ink }}>{t('help.familyOnly')}</Small> : null}
              </View>
            </Row>
          </Card>
          <Card tint={colors.coralSoft} style={{ gap: space(2) }}>
            <Small style={{ color: colors.ink }}>{t('trust.notEmergency')}</Small>
            <Button small kind="danger" icon="call" title={t('trust.crisis')} onPress={() => router.push('/tools/crisis')} style={{ alignSelf: 'flex-start' }} />
          </Card>

          {sentNote ? (
            <Card tint={colors.sageSoft}>
              <Small style={{ color: colors.sageDeep, fontWeight: '700' }}>{sentNote}</Small>
            </Card>
          ) : null}

          {!live ? (
            <Intro icon="information-circle">{t(demo ? (process.env.EXPO_PUBLIC_DEMO_SITE === '1' ? 'demoSite' : 'demo') : 'offline')}</Intro>
          ) : search.busy && !results ? (
            <Small>{t('searching')}</Small>
          ) : searchErr ? (
            <Card style={{ gap: space(2) }}>
              <Small style={{ color: colors.coralDeep }}>{searchErr}</Small>
              <Button small kind="secondary" icon="refresh" title={t('tryAgain')} onPress={runSearch} style={{ alignSelf: 'flex-start' }} />
            </Card>
          ) : results && results.length === 0 ? (
            <Empty icon="search-outline" title={t('results.emptyTitle')} body={t('results.emptyBody')} />
          ) : results ? (
            <Section title={t('results.count', { count: results.length })}>
              {results.map((l) => {
                const pending = pendingTo(l.staffId);
                return (
                  <ListingCard
                    key={l.staffId}
                    l={l}
                    asked={pending?.status ?? null}
                    onAsk={() => openAsk(l)}
                    onReviews={() => openReviews(l)}
                  />
                );
              })}
            </Section>
          ) : null}

          <Row style={{ flexWrap: 'wrap', gap: 8 }}>
            <Button kind="secondary" icon="create" title={t('results.edit')} onPress={() => setStep('prefs')} />
            <Button kind="ghost" title={t('startOver')} onPress={() => { setStep('safety'); setResults(null); setSearched(null); setSentNote(null); }} />
          </Row>
        </>
      ) : null}

      <RateProfessionals skipOrgIds={liveOrgIds} />

      <Sheet visible={!!askFor} onClose={() => (send.busy ? undefined : setAskFor(null))} title={askFor ? t('ask.title', { name: askFor.name }) : ''}>
        {askFor ? (
          <>
            <Field
              label={t('ask.messageLabel')}
              value={message}
              onChangeText={(v) => setMessage(v.slice(0, MESSAGE_MAX))}
              maxLength={MESSAGE_MAX}
              multiline
              editable={!send.busy}
              placeholder={t('ask.placeholder')}
            />
            <Small>{t('ask.count', { count: message.length, max: MESSAGE_MAX })}</Small>
            <Card tint={colors.bridgeSoft} style={{ flexDirection: 'row', gap: space(2), alignItems: 'flex-start' }}>
              <Ionicons name="lock-closed" size={16} color={colors.bridge} style={{ marginTop: 2 }} />
              <Small style={{ flex: 1, color: colors.ink }}>{t('ask.consent', { name: askFor.name, practice: askFor.orgName })}</Small>
            </Card>
            {sendErr ? <Small style={{ color: colors.coralDeep }}>{sendErr}</Small> : null}
            <Button icon="paper-plane" title={send.busy ? t('common:actions.oneMoment') : t('ask.send')} disabled={send.busy} onPress={doSend} />
          </>
        ) : null}
      </Sheet>

      <Sheet visible={!!reviewsFor} onClose={() => setReviewsFor(null)} title={reviewsFor ? t('reviews.title', { name: reviewsFor.name }) : ''}>
        <Small>{t('reviews.about')}</Small>
        {reviewsErr ? <Small style={{ color: colors.coralDeep }}>{reviewsErr}</Small> : reviews === null ? <Small>{t('reviews.loading')}</Small> : reviews.length === 0 ? <Small>{t('reviews.none')}</Small> : null}
        {(reviews ?? []).map((r) => (
          <Card key={r.id} style={{ gap: space(2) }}>
            <Row style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
              <Stars value={r.rating} size={16} />
              <Small>{fmtWhen(r.createdAt)}</Small>
            </Row>
            {r.body ? <Body>{r.body}</Body> : null}
            <Small>{r.state ? t('reviews.from', { name: r.displayName, state: t(`states.${r.state}`, { defaultValue: r.state }) }) : r.displayName}</Small>
            {r.reply ? (
              <View style={{ backgroundColor: colors.bg, borderRadius: radius.sm, padding: space(3), gap: 4 }}>
                <Label>{t('reviews.reply')}</Label>
                <Small style={{ color: colors.ink }}>{r.reply}</Small>
              </View>
            ) : null}
            <ReportReview id={r.id} canBlock />
          </Card>
        ))}
      </Sheet>
    </Screen>
  );
}

function ListingCard({ l, asked, onAsk, onReviews }: { l: DirectoryListing; asked: DirectoryRequest['status'] | null; onAsk: () => void; onReviews: () => void }) {
  const { t } = useTranslation('directory');
  const regulated = l.roles.some((r) => REGULATED_ROLES.includes(r));
  return (
    <Card style={{ gap: space(2) }}>
      <View>
        <H2>{l.name}</H2>
        <Small>{[l.title, l.orgName].filter(Boolean).join(' · ')}</Small>
      </View>
      <Row style={{ flexWrap: 'wrap', gap: 6 }}>
        {l.roles.map((r) => (
          <Pill key={r} text={t(`roles.${r}`)} color={colors.bridge} />
        ))}
      </Row>
      {l.credentials ? <Small style={{ color: colors.ink }}>{l.credentials}</Small> : null}
      {regulated && l.licensedStates.length ? (
        <Row style={{ gap: 6 }}>
          <Ionicons name="ribbon" size={14} color={colors.sage} />
          <Small style={{ flex: 1, color: colors.ink }}>
            {l.licenseNumber ? t('card.licensedNumber', { states: l.licensedStates.join(', '), number: l.licenseNumber }) : t('card.licensed', { states: l.licensedStates.join(', ') })}
          </Small>
        </Row>
      ) : null}
      <Row style={{ flexWrap: 'wrap', gap: 6 }}>
        {l.telehealth ? <Pill text={t('card.video')} icon="videocam" color={colors.plum} /> : null}
        {l.inPerson ? <Pill text={l.city ? t('card.inPersonCity', { city: l.city }) : t('card.inPerson')} icon="location" color={colors.plum} /> : null}
        {l.insurance ? <Pill text={t('card.insurance')} icon="card" color={colors.sage} /> : null}
      </Row>
      {l.languages.length ? <Small>{t('card.languages', { list: l.languages.map((x) => t(`langs.${x}`)).join(', ') })}</Small> : null}
      {l.feeNote ? <Small>{t('card.fee', { note: l.feeNote })}</Small> : null}
      {l.bio ? <Body>{l.bio}</Body> : null}
      <Row style={{ flexWrap: 'wrap', gap: 8 }}>
        {l.rating !== null ? (
          <Row style={{ gap: 4 }}>
            <Ionicons name="star" size={15} color={colors.sunrise} />
            <Small style={{ color: colors.ink, fontWeight: '700' }}>{t('card.rating', { rating: l.rating.toFixed(1) })}</Small>
          </Row>
        ) : null}
        {l.reviews > 0 ? (
          <Pressable accessibilityRole="button" onPress={onReviews} hitSlop={6}>
            <Small style={{ color: colors.bridgeDeep, fontWeight: '700', textDecorationLine: 'underline' }}>{t('card.reviews', { count: l.reviews })}</Small>
          </Pressable>
        ) : (
          <Small>{t('card.noReviews')}</Small>
        )}
      </Row>
      {asked === 'sent' ? (
        <Pill text={t('card.asked')} icon="time" color={colors.sunrise} />
      ) : asked === 'accepted' ? (
        <Pill text={t('card.accepted')} icon="checkmark-circle" color={colors.sage} />
      ) : (
        <Button icon="hand-left" title={t('card.ask')} onPress={onAsk} style={{ alignSelf: 'flex-start' }} />
      )}
    </Card>
  );
}

function RequestCard({ r, name, practice, connected, canConnect, onWithdraw, mine }: { r: DirectoryRequest; name: string | null; practice: string | null; connected: boolean; canConnect: boolean; onWithdraw: () => Promise<void>; mine: boolean }) {
  const { t } = useTranslation('directory');
  const tone = r.status === 'accepted' ? colors.sage : r.status === 'sent' ? colors.sunrise : colors.muted;
  return (
    <Card style={{ gap: space(2) }}>
      <Row style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
        <View style={{ flex: 1, minWidth: 160 }}>
          <Body style={{ fontWeight: '700' }}>{name ? t('requests.to', { name }) : t('requests.toUnknown')}</Body>
          <Small>{[practice, t('requests.sentOn', { when: fmtWhen(r.createdAt) })].filter(Boolean).join(' · ')}</Small>
        </View>
        <Pill text={t(`requests.status.${r.status}`)} color={tone} />
      </Row>
      {r.answerNote && r.status !== 'withdrawn' ? (
        <View style={{ backgroundColor: colors.bg, borderRadius: radius.sm, padding: space(3), gap: 4 }}>
          <Label>{t('requests.note')}</Label>
          <Small style={{ color: colors.ink }}>{r.answerNote}</Small>
        </View>
      ) : null}
      {/* Only the person who asked can take it back (the server holds to it). */}
      {r.status === 'sent' && mine ? (
        <ConfirmButton title={t('requests.withdraw')} message={t('requests.withdrawConfirm')} icon="close-circle" onConfirm={onWithdraw} />
      ) : null}
      {r.status === 'declined' ? <Small>{t('requests.declinedBody')}</Small> : null}
      {r.status === 'accepted' ? (
        connected ? (
          <Pill text={t('requests.connected')} icon="link" color={colors.sage} />
        ) : r.connectCode && canConnect ? (
          <>
            <Small>{t('requests.connectHow')}</Small>
            <Button
              icon="link"
              title={practice ? t('requests.connect', { practice }) : t('requests.connectPlain')}
              onPress={() => router.push({ pathname: '/tools/professionals', params: { code: r.connectCode! } })}
              style={{ alignSelf: 'flex-start' }}
            />
          </>
        ) : r.connectCode ? (
          <Small>{t('requests.connectParent')}</Small>
        ) : null
      ) : null}
    </Card>
  );
}
