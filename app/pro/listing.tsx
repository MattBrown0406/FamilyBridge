import { Ionicons } from '@expo/vector-icons';
import { ReportReview } from '@/components/directory/ReportReview';
import { Stack, router, useFocusEffect } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Switch, Text, View } from 'react-native';
import { ChoicePressable } from '@/components/ChoicePressable';
import { ProNotLoaded } from '@/components/pro/ProNotLoaded';
import { Body, Button, Card, Field, H2, Intro, Label, MultiChips, Pill, Row, Screen, Section, Small } from '@/components/ui';
import { useBusy } from '@/components/useBusy';
import { orgPaid } from '@/lib/chatRelease';
import { relTime } from '@/lib/dates';
import { LISTING_ROLES, US_STATES, myListing, myReviews, replyToReview, saveMyListing, setListingPaused, type DirectoryReview, type ListingInput, type ProListing } from '@/lib/directory';
import { limitTyped } from '@/lib/limits';
import { LISTING_MAX, cleanStates, listingDraft, listingProblems, needsLicense, orgCanList } from '@/lib/listingRules';
import { serverNowMs } from '@/lib/serverClock';
import { useFamily } from '@/store/FamilyStore';
import { usePro } from '@/store/ProStore';
import { colors, space } from '@/theme';

type MyReview = DirectoryReview & { hidden: boolean };
const LANGS = ['en', 'es'] as const;
const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));
const toggle = <T,>(list: readonly T[], v: T): T[] => (list.includes(v) ? list.filter((x) => x !== v) : [...list, v]);

/** The signed-in professional's own listing in "Find a professional": the form, its review status, and families' reviews. */
export default function ListingScreen() {
  const { t } = useTranslation('listing');
  const { mode } = useFamily();
  const { pro, me } = usePro();
  const live = mode === 'pro';
  const meId = pro?.meId;
  const paid = orgPaid(pro?.org);
  const owner = me?.role === 'owner';
  // The listing and reviews as last read for this person (another account's never show).
  const [read, setRead] = useState<{ staffId: string; listing: ProListing | null; reviews: MyReview[] } | null>(null);
  const [readErr, setReadErr] = useState<string | null>(null);
  const [draft, setDraft] = useState<ListingInput>(() => listingDraft(null));
  const [editing, setEditing] = useState(false);
  const [showProblems, setShowProblems] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [replies, setReplies] = useState<Record<string, string>>({});
  const [replyMsg, setReplyMsg] = useState<{ id: string; ok: boolean; text: string } | null>(null);
  const { busy, guard } = useBusy();
  const seq = useRef(0);

  const load = useCallback(async () => {
    if (!live || !meId) return;
    const mine = ++seq.current;
    setReadErr(null);
    try {
      const [listing, reviews] = await Promise.all([myListing(meId), myReviews(meId)]);
      if (mine === seq.current) setRead({ staffId: meId, listing, reviews });
    } catch (e) {
      if (mine === seq.current) setReadErr(errText(e));
    }
  }, [live, meId]);
  useFocusEffect(
    useCallback(() => {
      void load();
      return () => {
        seq.current++;
      };
    }, [load]),
  );

  const set = <K extends keyof ListingInput>(k: K, v: ListingInput[K]) => setDraft((d) => ({ ...d, [k]: v }));
  const save = () =>
    guard(async () => {
      const x: ListingInput = { ...draft, licensedStates: cleanStates(draft.licensedStates), servesStates: draft.inPerson ? cleanStates(draft.servesStates) : [] };
      if (listingProblems(x).length) return setShowProblems(true);
      setMsg(null);
      try {
        await saveMyListing(x);
        setEditing(false);
        setShowProblems(false);
        setMsg({ ok: true, text: t('saved') });
        await load();
      } catch (e) {
        setMsg({ ok: false, text: errText(e) });
      }
    });
  const pause = (paused: boolean) =>
    guard(async () => {
      setMsg(null);
      try {
        await setListingPaused(paused);
        await load();
      } catch (e) {
        setMsg({ ok: false, text: errText(e) });
      }
    });
  const reply = (r: MyReview) =>
    guard(async () => {
      setReplyMsg(null);
      try {
        await replyToReview(r.id, (replies[r.id] ?? r.reply ?? '').trim());
        setReplyMsg({ id: r.id, ok: true, text: t('reviews.replySaved') });
        setReplies(({ [r.id]: _, ...rest }) => rest);
        await load();
      } catch (e) {
        setReplyMsg({ id: r.id, ok: false, text: errText(e) });
      }
    });

  if (!pro) return <ProNotLoaded title={t('title')} />;
  const title = <Stack.Screen options={{ title: t('title') }} />;
  if (!live) {
    return (
      <Screen>
        {title}
        <Intro icon="search" color={colors.bridge}>
          {t('intro')}
        </Intro>
        <Card tint={colors.sunriseSoft} style={{ gap: space(2) }}>
          <Body style={{ fontWeight: '800' }}>{t('demo.title')}</Body>
          <Small style={{ color: colors.ink }}>{t('demo.body')}</Small>
        </Card>
      </Screen>
    );
  }
  const mine = read && read.staffId === meId ? read : null;
  const listing = mine?.listing ?? null;
  const reviews = mine?.reviews ?? [];
  // A treatment program, an outpatient program or a sober living home isn't listed (the server refuses the save): say
  // so instead of the form.
  const listable = orgCanList(pro.org.kind);
  const showForm = paid && listable && !!mine && (editing || !listing);
  const approvedOnce = listing?.status === 'approved' || listing?.status === 'paused';
  const problems = showProblems ? listingProblems({ ...draft, servesStates: draft.inPerson ? draft.servesStates : [] }) : [];
  const regulated = needsLicense(draft.roles);
  const serverNow = new Date(serverNowMs());

  return (
    <Screen>
      {title}
      <Intro icon="search" color={colors.bridge}>
        {t('intro')}
      </Intro>

      {!paid ? (
        <Card tint={colors.sunriseSoft} style={{ gap: space(2) }}>
          <Row>
            <Ionicons name="star" size={18} color={colors.sunrise} />
            <Body style={{ flex: 1, fontWeight: '800' }}>{t('paid.title')}</Body>
          </Row>
          <Small style={{ color: colors.ink }}>{owner ? t('paid.owner') : t('paid.staff')}</Small>
          {owner ? <Button small icon="card" title={t('paid.billing')} onPress={() => router.push('/pro/billing')} /> : null}
        </Card>
      ) : null}

      {paid && !listable ? (
        <Card tint={colors.sunriseSoft}>
          <Small style={{ color: colors.ink }}>{t('errors.treatmentProgram')}</Small>
        </Card>
      ) : null}

      {readErr ? (
        <Card tint={colors.coralSoft} style={{ gap: space(2) }}>
          <Small style={{ color: colors.ink }}>{readErr}</Small>
          <Button small kind="secondary" title={t('common:actions.tryAgain')} onPress={() => void load()} />
        </Card>
      ) : null}
      {!mine && !readErr ? <Small>{t('loading')}</Small> : null}

      {listing ? (
        <StatusCard
          listing={listing}
          paid={paid}
          busy={busy}
          onPause={pause}
          onEdit={
            paid && listable && !editing
              ? () => {
                  setDraft(listingDraft(listing));
                  setShowProblems(false);
                  setMsg(null);
                  setEditing(true);
                }
              : undefined
          }
        />
      ) : null}
      {msg ? <Small style={{ color: msg.ok ? colors.sageDeep : colors.coralDeep }}>{msg.text}</Small> : null}

      {showForm ? (
        <Section title={listing ? t('form.editTitle') : t('form.newTitle')}>
          <Small>{t('form.who')}</Small>

          <Label>{t('form.roles')}</Label>
          <MultiChips options={LISTING_ROLES} values={draft.roles} onToggle={(r) => set('roles', toggle(draft.roles, r))} labels={Object.fromEntries(LISTING_ROLES.map((r) => [r, t(`roles.${r}`)]))} />
          <Small>{t('form.rolesHint')}</Small>

          <Field label={t('form.credentials')} value={draft.credentials} onChangeText={(v) => set('credentials', v)} placeholder={t('form.credentialsPlaceholder')} maxLength={LISTING_MAX.credentials} />

          <Field label={regulated ? t('form.licenseRequired') : t('form.license')} value={draft.licenseNumber ?? ''} onChangeText={(v) => set('licenseNumber', v)} autoCapitalize="characters" maxLength={LISTING_MAX.licenseNumber} />
          <Label>{regulated ? t('form.licensedStatesRequired') : t('form.licensedStates')}</Label>
          <Small>{t('form.licensedStatesHint')}</Small>
          <MultiChips options={US_STATES} values={draft.licensedStates as (typeof US_STATES)[number][]} onToggle={(s) => set('licensedStates', toggle(draft.licensedStates, s))} />

          <SwitchRow label={t('form.telehealth')} value={draft.telehealth} onChange={(v) => set('telehealth', v)} />
          <SwitchRow label={t('form.inPerson')} value={draft.inPerson} onChange={(v) => set('inPerson', v)} />
          {draft.inPerson ? (
            <>
              <Label>{t('form.servesStates')}</Label>
              <Small>{t('form.servesStatesHint')}</Small>
              <MultiChips options={US_STATES} values={draft.servesStates as (typeof US_STATES)[number][]} onToggle={(s) => set('servesStates', toggle(draft.servesStates, s))} />
            </>
          ) : null}
          <Field label={t('form.city')} value={draft.city ?? ''} onChangeText={(v) => set('city', v)} maxLength={LISTING_MAX.city} />

          <Label>{t('form.languages')}</Label>
          <MultiChips options={LANGS} values={draft.languages} onToggle={(l) => set('languages', toggle(draft.languages, l))} labels={{ en: t('languages.en'), es: t('languages.es') }} />

          <SwitchRow label={t('form.insurance')} value={draft.insurance} onChange={(v) => set('insurance', v)} />
          <Field label={t('form.feeNote')} value={draft.feeNote ?? ''} onChangeText={(v) => set('feeNote', v)} placeholder={t('form.feeNotePlaceholder')} maxLength={LISTING_MAX.feeNote} />
          <Field label={t('form.bio')} value={draft.bio} onChangeText={(v) => set('bio', limitTyped(draft.bio, v, LISTING_MAX.bio))} placeholder={t('form.bioPlaceholder')} multiline />
          <Small>{t('form.bioCount', { count: Array.from(draft.bio).length, max: LISTING_MAX.bio })}</Small>

          <ChoicePressable
            accessibilityRole="checkbox"
            aria-checked={draft.noKickbacks}
            onPress={() => set('noKickbacks', !draft.noKickbacks)}
            style={{ flexDirection: 'row', gap: space(2), alignItems: 'flex-start', paddingVertical: space(1) }}
          >
            <Ionicons name={draft.noKickbacks ? 'checkbox' : 'square-outline'} size={22} color={colors.bridgeDeep} />
            <Text style={{ flex: 1, color: colors.ink, fontSize: 15, fontWeight: '700' }}>{t('form.noKickbacks')}</Text>
          </ChoicePressable>
          <Small>{t('form.noKickbacksHint')}</Small>

          {problems.length ? (
            <View style={{ gap: 4 }}>
              {problems.map((p) => (
                <Small key={p} style={{ color: colors.coralDeep }}>
                  {t(`problems.${p}`)}
                </Small>
              ))}
            </View>
          ) : null}
          {/* Approved once: changes go live right away (FamilyBridge is told). Otherwise they wait for review. */}
          <Small>{t(approvedOnce ? 'form.reviewNoteLive' : 'form.reviewNote')}</Small>
          <Row style={{ flexWrap: 'wrap', gap: 8 }}>
            <Button icon="paper-plane" title={busy ? t('common:actions.oneMoment') : t(approvedOnce ? 'form.saveLive' : 'form.save')} disabled={busy} onPress={save} />
            {listing ? <Button kind="ghost" title={t('common:actions.cancel')} disabled={busy} onPress={() => setEditing(false)} /> : null}
          </Row>
        </Section>
      ) : null}

      {mine ? (
        <Section title={t('reviews.title')}>
          <Card tint={colors.plumSoft} style={{ flexDirection: 'row', gap: space(2), alignItems: 'flex-start' }}>
            <Ionicons name="shield-checkmark" size={16} color={colors.plum} style={{ marginTop: 2 }} />
            <Small style={{ flex: 1, color: colors.ink }}>{t('reviews.never')}</Small>
          </Card>
          {reviews.length === 0 ? <Small>{t('reviews.none')}</Small> : null}
          {reviews.map((r) => (
            <Card key={r.id} style={{ gap: space(2) }}>
              <Row style={{ justifyContent: 'space-between' }}>
                <Stars rating={r.rating} label={t('reviews.stars', { count: r.rating })} />
                <Small>{relTime(r.createdAt, serverNow)}</Small>
              </Row>
              <Small style={{ color: colors.ink }}>{r.state ? t('reviews.byState', { name: r.displayName, state: r.state }) : r.displayName}</Small>
              {r.body ? <Body>{r.body}</Body> : null}
              {r.hidden ? <Pill text={t('reviews.hidden')} color={colors.muted} icon="eye-off" /> : null}
              <Field
                label={t('reviews.reply')}
                value={replies[r.id] ?? r.reply ?? ''}
                onChangeText={(v) => setReplies((x) => ({ ...x, [r.id]: limitTyped(x[r.id] ?? r.reply ?? '', v, LISTING_MAX.reply) }))}
                placeholder={t('reviews.replyPlaceholder')}
                multiline
              />
              <Button small kind="secondary" icon="chatbubble-ellipses" title={t('reviews.saveReply')} disabled={busy || (replies[r.id] ?? r.reply ?? '') === (r.reply ?? '')} onPress={() => reply(r)} />
              {replyMsg?.id === r.id ? <Small style={{ color: replyMsg.ok ? colors.sageDeep : colors.coralDeep }}>{replyMsg.text}</Small> : null}
              <ReportReview id={r.id} />
            </Card>
          ))}
        </Section>
      ) : null}
    </Screen>
  );
}

function StatusCard({ listing, paid, busy, onPause, onEdit }: { listing: ProListing; paid: boolean; busy: boolean; onPause: (paused: boolean) => void; onEdit?: () => void }) {
  const { t } = useTranslation('listing');
  const look = {
    pending: { icon: 'hourglass' as const, color: colors.sunrise, tint: colors.sunriseSoft },
    approved: { icon: 'checkmark-circle' as const, color: colors.sage, tint: colors.sageSoft },
    rejected: { icon: 'close-circle' as const, color: colors.coral, tint: colors.coralSoft },
    paused: { icon: 'pause-circle' as const, color: colors.muted, tint: colors.card },
  }[listing.status];
  return (
    <Card tint={look.tint} style={{ gap: space(2) }}>
      <Row>
        <Ionicons name={look.icon} size={20} color={look.color} />
        <H2 style={{ flex: 1 }}>{t(`status.${listing.status}.title`)}</H2>
      </Row>
      <Small style={{ color: colors.ink }}>{t(`status.${listing.status}.body`)}</Small>
      {listing.status === 'rejected' ? <Small style={{ color: colors.ink }}>{listing.reviewNote ? t('status.note', { note: listing.reviewNote }) : t('status.noNote')}</Small> : null}
      {listing.status === 'approved' && !paid ? <Small style={{ color: colors.coralDeep }}>{t('status.hiddenUnpaid')}</Small> : null}
      <Row style={{ flexWrap: 'wrap', gap: 8 }}>
        {listing.status === 'approved' ? <Button small kind="secondary" icon="pause" title={t('status.pause')} disabled={busy} onPress={() => onPause(true)} /> : null}
        {listing.status === 'paused' ? <Button small kind="success" icon="play" title={t('status.resume')} disabled={busy} onPress={() => onPause(false)} /> : null}
        {onEdit ? <Button small kind="secondary" icon="create" title={t('status.edit')} disabled={busy} onPress={onEdit} /> : null}
      </Row>
    </Card>
  );
}

function SwitchRow({ label, value, onChange }: { label: string; value: boolean; onChange: (v: boolean) => void }) {
  return (
    <Row style={{ alignItems: 'center' }}>
      <Body style={{ flex: 1 }}>{label}</Body>
      <Switch accessibilityLabel={label} value={value} onValueChange={onChange} />
    </Row>
  );
}

function Stars({ rating, label }: { rating: number; label: string }) {
  return (
    <View accessible accessibilityLabel={label} style={{ flexDirection: 'row', gap: 2 }}>
      {[1, 2, 3, 4, 5].map((n) => (
        <Ionicons key={n} name={n <= rating ? 'star' : 'star-outline'} size={14} color={colors.sunrise} />
      ))}
    </View>
  );
}
