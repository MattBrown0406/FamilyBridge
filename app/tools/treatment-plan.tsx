import { Ionicons } from '@expo/vector-icons';
import { Stack, router } from 'expo-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Linking, View } from 'react-native';
import { callNumber } from '@/components/callNumber';
import { useUnsavedGuard } from '@/components/unsavedChanges';
import { useTogether } from '@/components/together/useTogether';
import { Body, Button, Card, Empty, Field, H2, IconButton, Intro, Label, MemberPicker, Pill, Row, Screen, Section, Sheet, Small } from '@/components/ui';
import { relTime } from '@/lib/dates';
import { webLink } from '@/lib/webLink';
import { friendlyError } from '@/lib/errors';
import { uid } from '@/lib/id';
import { clip } from '@/lib/limits';
import { helpRequest, samePactBody } from '@/lib/together';
import { useFamily } from '@/store/FamilyStore';
import { colors, space } from '@/theme';
import type { TreatmentOption, TreatmentPlanData } from '@/types';

/** Everything ready for the moment the loved one says yes — and the steps to take when they do. */
/** What a plan holds (tidy keeps a saved plan to it): Add goes away at each cap, with a note, instead of adding nothing. */
const OPTIONS_MAX = 8;
const BAG_MAX = 30;

export default function TreatmentPlanScreen() {
  const { t } = useTranslation('together');
  const { state, save: saveEdit, poll, readGen } = useFamily();
  const { lovedName, helper } = useTogether();
  const plan = state.treatmentPlans[0];
  const blank: TreatmentPlanData = { options: [], insurance: '', driver: '', bag: t('treatment.bagDefault', { returnObjects: true }) as string[], invitation: '' };
  const [draft, setDraft] = useState<TreatmentPlanData>(plan?.data ?? blank);
  // The plan the draft was taken from (its updatedAt, or null: none yet), and whether another helper saved since.
  const [base, setBase] = useState<string | null>(plan?.updatedAt ?? null);
  const [stale, setStale] = useState(false);
  // Why the last save didn't go through (the server refused it; the store undid it).
  const [failed, setFailed] = useState<string | null>(null);
  // After a refused save: the updatedAt that save wrote (the server may have it after all: an answer lost on the way
  // back), and, while no read has been put on screen since, the store's read count then. Until a read shows, the plan
  // on screen may be that refused edit, kept by the store with another edit on top, which the server never had: a
  // save built on it changes no row, so none is sent until a read shows what the server has.
  const [attempt, setAttempt] = useState<string | undefined>(undefined);
  const [refusedAt, setRefusedAt] = useState<number | null>(null);
  // A save on its way: Save waits for it, so only one result at a time moves the base or the draft. `flight` is read
  // at once (a second tap before the screen draws again); `busy` draws the button.
  // `edits` counts changes to the draft: one made while a save is on its way wasn't in it, so that save shows no Saved.
  // `clean`: the count at the last point the draft and the saved plan were the same.
  const [flight] = useState(() => ({ on: false, edits: 0, last: 0, clean: 0 }));
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [optOpen, setOptOpen] = useState(false);
  const [opt, setOpt] = useState<TreatmentOption>({ name: '' });
  const [item, setItem] = useState('');
  const help = helpRequest(state);
  const helpers = state.members.filter((m) => m.role !== 'recovery' && m.role !== 'professional' && !m.left && m.status !== 'pending').map((m) => m.id);
  const tidy = (d: TreatmentPlanData): TreatmentPlanData => ({ ...d, bag: d.bag.map((b) => b.trim()).filter(Boolean).slice(0, BAG_MAX), insurance: clip(d.insurance.trim(), 500), driver: clip(d.driver.trim(), 200), invitation: clip(d.invitation.trim(), 600) });
  // Options and bag items change the draft only, until Save: leaving asks first. Another helper's save alone doesn't.
  useUnsavedGuard(flight.edits !== flight.clean && !samePactBody(tidy(draft), tidy(plan?.data ?? blank)));

  if (!helper) {
    return (
      <Screen>
        <Stack.Screen options={{ title: t('treatment.title') }} />
        <Empty icon="medkit" title={t('treatment.title')} body={t('treatment.helpersOnly')} />
      </Screen>
    );
  }

  const change = (patch: Partial<TreatmentPlanData>) => {
    flight.edits++;
    setDraft((d) => ({ ...d, ...patch }));
    setSaved(false);
  };
  const at = (p: (typeof state.treatmentPlans)[number] | undefined) => p?.updatedAt ?? null;
  // The plan on screen is this draft's own: the one it was taken from, or this screen's refused save that reached the
  // server after all. Anything else is another helper's.
  const ownOf = (p: (typeof state.treatmentPlans)[number] | undefined) => (at(p) === base ? base : attempt !== undefined && at(p) === attempt ? attempt : undefined);
  // Changes typed here that no save holds yet.
  const dirty = () => flight.edits !== flight.clean;
  const save = async () => {
    if (flight.on) return;
    const data = tidy(draft);
    const unread = refusedAt !== null && readGen() === refusedAt;
    const cur = state.treatmentPlans[0];
    if (!unread) {
      const own = ownOf(cur);
      // Right after a stale save the draft is the other helper's plan: saving it unchanged would show Saved though
      // nothing of this edit was saved. Keep the note until there is a change of one's own to save.
      if (stale && own !== undefined && samePactBody(data, tidy(cur?.data ?? blank))) return;
      // Another helper saved meanwhile. With nothing typed here, theirs is shown. With changes typed here, neither side
      // is replaced: the card above Save asks (see their version, or keep this one).
      if (own === undefined) return dirty() ? askWhich() : showTheirs(cur);
    }
    // Each save's time is its own (it tells this screen's saves apart): never the same millisecond as the last one.
    flight.last = Math.max(Date.now(), flight.last + 1);
    const now = new Date(flight.last).toISOString();
    const lastFailure = failed;
    const sentAt = flight.edits;
    let from: string | null = null;
    let wrote = false;
    let held = false;
    let theirs: (typeof state.treatmentPlans)[number] | undefined;
    setStale(false);
    setSaved(false);
    setFailed(null);
    flight.on = true;
    setBusy(true);
    let refused: string | null = null;
    let readsBefore = 0;
    try {
      // A read first, so the plan on screen is the server's again.
      if (unread) await Promise.resolve(poll()).catch(() => {});
      const stillUnread = unread && readGen() === refusedAt;
      readsBefore = readGen();
      refused = await saveEdit((s) => {
        const live = s.treatmentPlans[0];
        if (stillUnread) {
          held = true;
          return s;
        }
        const own = ownOf(live);
        if (own === undefined) {
          theirs = live;
          return s;
        }
        from = own;
        wrote = true;
        return { ...s, treatmentPlans: live ? [{ ...live, data, updatedAt: now }] : [{ id: uid(), data, updatedAt: now }] };
      });
    } finally {
      flight.on = false;
      setBusy(false);
    }
    if (held) {
      // No read could show the server's plan yet: nothing sent. The draft and the note stay for the next Save.
      setFailed(lastFailure ?? friendlyError(null));
      return;
    }
    if (!wrote) return dirty() ? askWhich() : showTheirs(theirs);
    if (refused) {
      // The draft stays. Its base is the plan this save was built on; a read-back put on screen with the refusal
      // already shows the server's copy, otherwise the next Save reads first.
      setBase(from);
      setAttempt(now);
      setRefusedAt(readGen() !== readsBefore ? null : readsBefore);
      setFailed(friendlyError(refused));
      return;
    }
    setBase(now);
    setAttempt(undefined);
    setRefusedAt(null);
    flight.clean = sentAt;
    // Saved means what is on screen is saved: not if it was changed while this save was on its way. The draft is then
    // what was saved (trimmed, blank items gone), so nothing on screen differs from the plan.
    if (flight.edits === sentAt) {
      setDraft(data);
      setSaved(true);
    }
  };
  // Another helper saved the plan since this draft was taken: saving would erase it. Show theirs to redo the edit on.
  // `note`: say that nothing was saved (a Save that found theirs); none when the helper chose to see theirs.
  const showTheirs = (p: (typeof state.treatmentPlans)[number] | undefined, note = true) => {
    flight.clean = flight.edits;
    setDraft(p?.data ?? blank);
    setBase(p?.updatedAt ?? null);
    setAttempt(undefined);
    setRefusedAt(null);
    setStale(note);
    setSaved(false);
    setFailed(null);
  };
  // Nothing saved and nothing replaced: the draft stays, and the card (theirsUnder) asks which version to go on with.
  const askWhich = () => {
    setStale(false);
    setSaved(false);
    setFailed(null);
  };
  // This draft goes on, on top of their save: the next Save replaces theirs with it (the helper chose to).
  const keepMine = () => {
    setBase(at(plan));
    setAttempt(undefined);
    setRefusedAt(null);
    setStale(false);
  };
  // The saved plan changed underneath (another helper's save, or the family's real plan arriving after the first draw):
  // seen as soon as it is on this phone, not only at the next Save. No save on its way, and not while the plan on screen
  // may be this screen's own refused edit.
  const theirsUnder = !flight.on && !(refusedAt !== null && readGen() === refusedAt) && ownOf(plan) === undefined;
  // Nothing typed here: the draft simply follows the saved plan. (State set while drawing: React draws again at once.)
  if (theirsUnder && !dirty()) {
    setDraft(plan?.data ?? blank);
    setBase(at(plan));
    setAttempt(undefined);
    setRefusedAt(null);
    setSaved(false);
  }

  const optionsFull = draft.options.length >= OPTIONS_MAX;
  const bagFull = draft.bag.length >= BAG_MAX;
  const addItem = () => {
    if (!item.trim() || bagFull) return;
    change({ bag: [...draft.bag, item.trim()] });
    setItem('');
  };
  const addOption = () => {
    if (!opt.name.trim() || optionsFull) return;
    change({ options: [...draft.options, { name: clip(opt.name.trim(), 120), phone: opt.phone?.trim() || undefined, url: opt.url?.trim() || undefined, note: opt.note?.trim() || undefined }] });
    setOpt({ name: '' });
    setOptOpen(false);
  };

  return (
    <Screen>
      <Stack.Screen options={{ title: t('treatment.title') }} />
      {help ? (
        <Card tint={colors.sageSoft} style={{ gap: space(2.5), borderColor: colors.sage }}>
          <Row>
            <Ionicons name="sunny" size={22} color={colors.sage} />
            <H2 style={{ flex: 1 }}>{t('treatment.windowTitle')}</H2>
          </Row>
          <Body>{t('treatment.windowBody', { name: lovedName, when: relTime(help.createdAt) })}</Body>
          {help.note ? <Body style={{ fontStyle: 'italic' }}>“{help.note}”</Body> : null}
          {(t('treatment.windowSteps', { returnObjects: true }) as string[]).map((s, i) => (
            <Row key={i} style={{ alignItems: 'flex-start' }}>
              <Body style={{ fontWeight: '800', color: colors.sageDeep }}>{i + 1}</Body>
              <Body style={{ flex: 1 }}>{s}</Body>
            </Row>
          ))}
          <Button kind="secondary" icon="call" title={t('treatment.sos')} onPress={() => router.push('/tools/crisis')} />
        </Card>
      ) : (
        <Intro icon="medkit" color={colors.sage}>{t('treatment.intro', { name: lovedName })}</Intro>
      )}

      {draft.invitation ? (
        <Card tint={colors.bridgeSoft} style={{ gap: 4 }}>
          <Label>{t('treatment.invitation')}</Label>
          <Body style={{ fontStyle: 'italic' }}>“{draft.invitation}”</Body>
          {draft.messengerId ? <Small>{t('treatment.messenger')}: {state.members.find((m) => m.id === draft.messengerId)?.name}</Small> : null}
        </Card>
      ) : null}

      <Section title={t('treatment.options')} action={optionsFull ? undefined : <Button small kind="ghost" icon="add" title={t('treatment.addOption')} onPress={() => setOptOpen(true)} />}>
        {draft.options.length === 0 ? <Small>{t('treatment.optionsEmpty')}</Small> : null}
        {optionsFull ? <Small>{t('treatment.optionsFull', { count: OPTIONS_MAX })}</Small> : null}
        {draft.options.map((o, i) => (
          <Card key={`${o.name}-${i}`} style={{ gap: space(2) }}>
            <Row style={{ justifyContent: 'space-between' }}>
              <H2 style={{ flex: 1, fontSize: 15 }}>{o.name}</H2>
              <IconButton icon="trash-outline" color={colors.muted} label={t('common:actions.remove')} onPress={() => change({ options: draft.options.filter((_, j) => j !== i) })} />
            </Row>
            {o.note ? <Small style={{ color: colors.ink }}>{o.note}</Small> : null}
            <Row style={{ flexWrap: 'wrap', gap: 8 }}>
              {o.phone ? <Button small kind="secondary" icon="call" title={`${t('treatment.call')} ${o.phone}`} onPress={() => callNumber(o.phone!)} /> : null}
              {webLink(o.url) ? <Button small kind="ghost" icon="open-outline" title={t('treatment.optionUrl')} onPress={() => Linking.openURL(webLink(o.url)!).catch(() => {})} /> : null}
            </Row>
            {/* What can't be a link is still what they typed: an address of some kind, shown rather than dropped. */}
            {o.url && !webLink(o.url) ? <Small style={{ color: colors.ink }}>{o.url}</Small> : null}
          </Card>
        ))}
      </Section>

      <Section title={t('treatment.insurance')}>
        <Field placeholder={t('treatment.insurancePlaceholder')} value={draft.insurance} onChangeText={(v) => change({ insurance: v })} multiline maxLength={500} />
      </Section>
      <Section title={t('treatment.driver')}>
        <Field placeholder={t('treatment.driverPlaceholder')} value={draft.driver} onChangeText={(v) => change({ driver: v })} maxLength={200} />
      </Section>
      <Section title={t('treatment.bag')}>
        <Card style={{ gap: space(2) }}>
          {draft.bag.map((b, i) => (
            <Row key={`${b}-${i}`}>
              <Ionicons name="checkbox-outline" size={18} color={colors.sage} />
              <Body style={{ flex: 1 }}>{b}</Body>
              <IconButton icon="close" color={colors.muted} label={t('common:actions.remove')} onPress={() => change({ bag: draft.bag.filter((_, j) => j !== i) })} />
            </Row>
          ))}
          {bagFull ? (
            <Small>{t('treatment.bagFull', { count: BAG_MAX })}</Small>
          ) : (
            <Row>
              <View style={{ flex: 1 }}>
                <Field value={item} onChangeText={setItem} placeholder={t('treatment.addItem')} maxLength={120} onSubmitEditing={addItem} />
              </View>
              <Button small title={t('common:actions.add')} disabled={!item.trim()} onPress={addItem} />
            </Row>
          )}
        </Card>
      </Section>
      <Section title={t('treatment.invitation')}>
        <Field placeholder={t('treatment.invitationPlaceholder')} value={draft.invitation} onChangeText={(v) => change({ invitation: v })} multiline maxLength={600} />
        <Label>{t('treatment.messenger')}</Label>
        <Small>{t('treatment.messengerHint', { name: lovedName })}</Small>
        <MemberPicker value={draft.messengerId ?? ''} onChange={(id) => change({ messengerId: id })} only={helpers} />
      </Section>

      {saved ? <Pill text={t('treatment.saved')} color={colors.sage} icon="checkmark" /> : null}
      {stale ? <Small style={{ color: colors.coralDeep }}>{t('common:errors.savedByAnother')}</Small> : null}
      {theirsUnder && dirty() ? (
        <Card tint={colors.sunriseSoft} style={{ gap: space(2) }}>
          <Small style={{ color: colors.ink }}>{t('treatment.changedUnder')}</Small>
          <Row style={{ flexWrap: 'wrap', gap: 8 }}>
            <Button small kind="secondary" icon="eye" title={t('treatment.seeTheirs')} onPress={() => showTheirs(plan, false)} />
            <Button small kind="ghost" icon="create-outline" title={t('treatment.keepMine')} onPress={keepMine} />
          </Row>
        </Card>
      ) : null}
      {failed ? <Small style={{ color: colors.coralDeep }}>{failed}</Small> : null}
      <Button icon="save" title={busy ? t('common:actions.saving') : t('treatment.save')} disabled={busy} onPress={save} />

      <Sheet visible={optOpen} onClose={() => setOptOpen(false)} title={t('treatment.addOption')}>
        <Field label={t('treatment.optionName')} value={opt.name} onChangeText={(v) => setOpt({ ...opt, name: v })} maxLength={120} />
        <Field label={t('treatment.optionPhone')} value={opt.phone ?? ''} onChangeText={(v) => setOpt({ ...opt, phone: v })} keyboardType="phone-pad" maxLength={30} />
        <Field label={t('treatment.optionUrl')} value={opt.url ?? ''} onChangeText={(v) => setOpt({ ...opt, url: v })} autoCapitalize="none" keyboardType="url" maxLength={300} />
        <Field label={t('treatment.optionNote')} value={opt.note ?? ''} onChangeText={(v) => setOpt({ ...opt, note: v })} multiline maxLength={300} />
        <Button title={t('common:actions.add')} disabled={!opt.name.trim() || optionsFull} onPress={addOption} />
      </Sheet>
    </Screen>
  );
}
