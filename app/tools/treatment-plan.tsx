import { Ionicons } from '@expo/vector-icons';
import { Stack, router } from 'expo-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Linking, View } from 'react-native';
import { callNumber } from '@/components/callNumber';
import { useTogether } from '@/components/together/useTogether';
import { Body, Button, Card, Empty, Field, H2, IconButton, Intro, Label, MemberPicker, Pill, Row, Screen, Section, Sheet, Small } from '@/components/ui';
import { relTime } from '@/lib/dates';
import { friendlyError } from '@/lib/errors';
import { uid } from '@/lib/id';
import { clip } from '@/lib/limits';
import { helpRequest, planChangedSince, samePactBody } from '@/lib/together';
import { useFamily } from '@/store/FamilyStore';
import { colors, space } from '@/theme';
import type { TreatmentOption, TreatmentPlanData } from '@/types';

/** Everything ready for the moment the loved one says yes — and the steps to take when they do. */
export default function TreatmentPlanScreen() {
  const { t } = useTranslation('together');
  const { state, save: saveEdit, poll } = useFamily();
  const { lovedName, helper } = useTogether();
  const plan = state.treatmentPlans[0];
  const blank: TreatmentPlanData = { options: [], insurance: '', driver: '', bag: t('treatment.bagDefault', { returnObjects: true }) as string[], invitation: '' };
  const [draft, setDraft] = useState<TreatmentPlanData>(plan?.data ?? blank);
  // The plan the draft was taken from (its updatedAt, or null: none yet), and whether another helper saved since.
  const [base, setBase] = useState<string | null>(plan?.updatedAt ?? null);
  const [stale, setStale] = useState(false);
  // Why the last save didn't go through (the server refused it; the store undid it).
  const [failed, setFailed] = useState<string | null>(null);
  // After a refused save, the plan from before it (before the first, after several refused in a row): the store went
  // back to it unless another edit was on top, when the refused one stays on screen (then `base` still matches). The
  // next Save builds on whichever is there.
  const [retryFrom, setRetryFrom] = useState<string | null | undefined>(undefined);
  // A save on its way: Save waits for it, so only one result at a time moves the base or the draft. `flight` is read
  // at once (a second tap before the screen draws again); `busy` draws the button.
  // `edits` counts changes to the draft: one made while a save is on its way wasn't in it, so that save shows no Saved.
  const [flight] = useState(() => ({ on: false, edits: 0 }));
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState(false);
  const [optOpen, setOptOpen] = useState(false);
  const [opt, setOpt] = useState<TreatmentOption>({ name: '' });
  const [item, setItem] = useState('');
  const help = helpRequest(state);
  const helpers = state.members.filter((m) => m.role !== 'recovery' && m.role !== 'professional' && !m.left && m.status !== 'pending').map((m) => m.id);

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
  const tidy = (d: TreatmentPlanData): TreatmentPlanData => ({ ...d, bag: d.bag.map((b) => b.trim()).filter(Boolean).slice(0, 30), insurance: clip(d.insurance.trim(), 500), driver: clip(d.driver.trim(), 200), invitation: clip(d.invitation.trim(), 600) });
  const save = async () => {
    if (flight.on) return;
    const data = tidy(draft);
    const cur = state.treatmentPlans[0];
    // The store still shows a refused save (another edit was on top of it). The server never had that copy, so a save
    // built on it changes no row: read the family first, and build on the plan from before it once that is back. If
    // the read can't bring it back yet, nothing is sent: the draft and the first failure's note stay, and the next
    // Save tries again.
    const kept = retryFrom !== undefined && !planChangedSince(cur, base) ? base : undefined;
    const own = kept !== undefined ? retryFrom : !planChangedSince(cur, base) ? base : retryFrom !== undefined && !planChangedSince(cur, retryFrom) ? retryFrom : undefined;
    // Right after a stale save the draft is the other helper's plan: saving it unchanged would show Saved though
    // nothing of this edit was saved. Keep the note until there is a change of one's own to save.
    if (stale && kept === undefined && own !== undefined && samePactBody(data, tidy(cur?.data ?? blank))) return;
    if (own === undefined) {
      // Another helper saved the plan since this draft was taken: saving would erase it. Show theirs to redo the edit.
      setDraft(cur?.data ?? blank);
      setBase(cur?.updatedAt ?? null);
      setStale(true);
      setSaved(false);
      setFailed(null);
      setRetryFrom(undefined);
      return;
    }
    const now = new Date().toISOString();
    const from = own;
    // Built on a refused save the store kept on screen: if this one fails as well, the store goes back to the plan
    // from before the first of them, so that stays the one to retry on.
    const earlier = own === base && retryFrom !== undefined ? retryFrom : from;
    const lastFailure = failed;
    const sentAt = flight.edits;
    let wrote = false;
    let theirs: (typeof state.treatmentPlans)[number] | undefined;
    let onKept = false;
    // The store shows this save at once, at this time.
    setBase(now);
    setRetryFrom(undefined);
    setStale(false);
    setSaved(false);
    setFailed(null);
    flight.on = true;
    setBusy(true);
    let refused: string | null = null;
    try {
      if (kept !== undefined) await Promise.resolve(poll?.()).catch(() => {});
      refused = await saveEdit((s) => {
        if (kept !== undefined && !planChangedSince(s.treatmentPlans[0], kept)) {
          onKept = true;
          return s;
        }
        if (planChangedSince(s.treatmentPlans[0], from)) {
          theirs = s.treatmentPlans[0];
          return s;
        }
        wrote = true;
        return { ...s, treatmentPlans: s.treatmentPlans[0] ? [{ ...s.treatmentPlans[0], data, updatedAt: now }] : [{ id: uid(), data, updatedAt: now }] };
      });
    } finally {
      flight.on = false;
      setBusy(false);
    }
    if (onKept) {
      // Still the refused copy on screen: nothing sent. Point back at it, as before this press.
      setBase(kept!);
      setRetryFrom(from);
      setFailed(lastFailure ?? friendlyError(null));
      return;
    }
    if (!wrote) {
      const cur: (typeof state.treatmentPlans)[number] | undefined = theirs;
      // Nothing sent: another helper's save reached the store just before. Show theirs, as the note says, to redo the
      // edit on.
      setDraft(cur?.data ?? blank);
      setBase(cur?.updatedAt ?? null);
      setStale(true);
      return;
    }
    if (refused) {
      // The server refused it. The draft stays, and the next Save builds on what the store shows by then: the plan
      // from before (it went back) or this one (another edit came on top, so it stayed).
      setRetryFrom(earlier);
      setFailed(friendlyError(refused));
      return;
    }
    // Saved means what is on screen is saved: not if it was changed while this save was on its way.
    if (flight.edits === sentAt) setSaved(true);
  };
  const addOption = () => {
    if (!opt.name.trim()) return;
    change({ options: [...draft.options, { name: clip(opt.name.trim(), 120), phone: opt.phone?.trim() || undefined, url: opt.url?.trim() || undefined, note: opt.note?.trim() || undefined }].slice(0, 8) });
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
              <Body style={{ fontWeight: '800', color: colors.sage }}>{i + 1}</Body>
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

      <Section title={t('treatment.options')} action={<Button small kind="ghost" icon="add" title={t('treatment.addOption')} onPress={() => setOptOpen(true)} />}>
        {draft.options.length === 0 ? <Small>{t('treatment.optionsEmpty')}</Small> : null}
        {draft.options.map((o, i) => (
          <Card key={`${o.name}-${i}`} style={{ gap: space(2) }}>
            <Row style={{ justifyContent: 'space-between' }}>
              <H2 style={{ flex: 1, fontSize: 15 }}>{o.name}</H2>
              <IconButton icon="trash-outline" color={colors.muted} label={t('common:actions.remove')} onPress={() => change({ options: draft.options.filter((_, j) => j !== i) })} />
            </Row>
            {o.note ? <Small style={{ color: colors.ink }}>{o.note}</Small> : null}
            <Row style={{ flexWrap: 'wrap', gap: 8 }}>
              {o.phone ? <Button small kind="secondary" icon="call" title={`${t('treatment.call')} ${o.phone}`} onPress={() => callNumber(o.phone!)} /> : null}
              {o.url && /^https?:\/\//i.test(o.url) ? <Button small kind="ghost" icon="open-outline" title={t('treatment.optionUrl')} onPress={() => Linking.openURL(o.url!).catch(() => {})} /> : null}
            </Row>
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
          <Row>
            <View style={{ flex: 1 }}>
              <Field value={item} onChangeText={setItem} placeholder={t('treatment.addItem')} maxLength={120} onSubmitEditing={() => { if (item.trim()) { change({ bag: [...draft.bag, item.trim()] }); setItem(''); } }} />
            </View>
            <Button small title={t('common:actions.add')} disabled={!item.trim()} onPress={() => { change({ bag: [...draft.bag, item.trim()] }); setItem(''); }} />
          </Row>
        </Card>
      </Section>
      <Section title={t('treatment.invitation')}>
        <Field placeholder={t('treatment.invitationPlaceholder')} value={draft.invitation} onChangeText={(v) => change({ invitation: v })} multiline maxLength={600} />
        <Label>{t('treatment.messenger')}</Label>
        <Small>{t('treatment.messengerHint', { name: lovedName })}</Small>
        <MemberPicker value={draft.messengerId ?? ''} onChange={(id) => change({ messengerId: id })} only={helpers} />
      </Section>

      {saved ? <Pill text={t('treatment.saved')} color={colors.sage} icon="checkmark" /> : null}
      {stale ? <Small style={{ color: colors.coral }}>{t('common:errors.savedByAnother')}</Small> : null}
      {failed ? <Small style={{ color: colors.coral }}>{failed}</Small> : null}
      <Button icon="save" title={busy ? t('common:actions.saving') : t('treatment.save')} disabled={busy} onPress={save} />

      <Sheet visible={optOpen} onClose={() => setOptOpen(false)} title={t('treatment.addOption')}>
        <Field label={t('treatment.optionName')} value={opt.name} onChangeText={(v) => setOpt({ ...opt, name: v })} maxLength={120} />
        <Field label={t('treatment.optionPhone')} value={opt.phone ?? ''} onChangeText={(v) => setOpt({ ...opt, phone: v })} keyboardType="phone-pad" maxLength={30} />
        <Field label={t('treatment.optionUrl')} value={opt.url ?? ''} onChangeText={(v) => setOpt({ ...opt, url: v })} autoCapitalize="none" keyboardType="url" maxLength={300} />
        <Field label={t('treatment.optionNote')} value={opt.note ?? ''} onChangeText={(v) => setOpt({ ...opt, note: v })} multiline maxLength={300} />
        <Button title={t('common:actions.add')} disabled={!opt.name.trim()} onPress={addOption} />
      </Sheet>
    </Screen>
  );
}
