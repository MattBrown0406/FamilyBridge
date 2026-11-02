import { Ionicons } from '@expo/vector-icons';
import { useAiConsent } from '@/components/AiConsent';
import { PlusUpsell, usePlus } from '@/components/PlusUpsell';
import { Stack, router } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ActivityIndicator, Pressable, Switch, View } from 'react-native';
import { ConfirmButton } from '@/components/ConfirmButton';
import { Avatar, Body, Button, Card, Empty, Field, H2, Intro, Label, Pill, Row, Screen, Section, Small } from '@/components/ui';
import { relTime } from '@/lib/dates';
import { forFamily } from '@/lib/familyGuard';
import { LIMITS, limitTyped, overLimit } from '@/lib/limits';
import { readDocument } from '@/lib/docAi';
import { friendlyError } from '@/lib/errors';
import { uid } from '@/lib/id';
import { withFeedback } from '@/lib/letters';
import { canManageFamily, recoveryMember } from '@/lib/scores';
import { supabase } from '@/lib/supabase';
import { useFamily } from '@/store/FamilyStore';
import { colors, space } from '@/theme';
import type { InterventionLetter, LetterFeedback, LetterSection } from '@/types';

const SECTIONS: LetterSection[] = ['love', 'memories', 'impact', 'noBlame', 'ask', 'bottomLine'];
const TONE_COLOR = { loving: colors.sage, mixed: colors.sunrise, harsh: colors.coral };

export default function Letters() {
  const ai = useAiConsent();
  const plus = usePlus();
  const { t } = useTranslation('letters');
  const { state, me, member, mode, update, save: saveFamily, poll } = useFamily();
  const live = mode === 'synced';
  const loved = recoveryMember(state);
  const [editing, setEditing] = useState<InterventionLetter | null>(null);
  const [guide, setGuide] = useState(false);
  // The letter whose AI read is running, and the last error with the letter it is about (another letter shows neither).
  const [busyId, setBusyId] = useState<string | null>(null);
  const [err, setErr] = useState<{ id: string; text: string } | null>(null);
  const [saved, setSaved] = useState(false);
  // A removed author's letter an approver is deleting or unsharing, and those unshared here (gone from view at once;
  // the next read no longer has them, since the approver can't read an unshared letter of theirs).
  const [rowBusy, setRowBusy] = useState<string | null>(null);
  const [unshared, setUnshared] = useState<string[]>([]);
  // The editor's latest letter, for feedback that arrives after more typing (or after Back).
  const editingNow = useRef<InterventionLetter | null>(null);
  editingNow.current = editing;
  // Each save takes a number: only the latest one's answer shows Saved or its refusal.
  const saveSeq = useRef(0);
  // Left (header Back) mid-read: the abandoned, unsaved edits must not be written into the stored letter.
  useEffect(
    () => () => {
      editingNow.current = null;
    },
    [],
  );

  if (me.role === 'recovery') {
    return (
      <Screen>
        <Stack.Screen options={{ title: t('title') }} />
        <Empty icon="mail-outline" title={t('notForYou.title')} body={t('notForYou.body')} />
      </Screen>
    );
  }

  const letters = state.letters ?? [];
  const mine = letters.filter((l) => l.authorId === me.id).sort((a, b) => b.updatedAt.localeCompare(a.updatedAt));
  // Only what the author shared with the family (in the demo every letter is on the phone; the server holds back the rest).
  const shared = letters.filter((l) => l.authorId !== me.id && l.shareFamily && !unshared.includes(l.id));
  const demo = mode === 'demo';
  // Removed from the family (left, no account): nobody can change their letters any more, so a parent or partner (an
  // approver) can delete one or stop sharing it, and nothing else (no edit). A current member's letter stays theirs.
  const authorGone = (l: InterventionLetter) => {
    const a = member(l.authorId);
    return !!a?.left && !a.userId;
  };
  const approver = canManageFamily(me, state.members, demo);

  const startNew = () => {
    setEditing({ id: uid(), authorId: me.id, recipient: loved?.name ?? '', body: '', status: 'draft', shareFamily: false, sharePro: false, updatedAt: new Date().toISOString() });
    setErr(null);
    setSaved(false);
    setGuide(true);
  };

  // Over the letters.body check the sync would refuse it: the text stays as it is, with this message.
  const tooLong = (id: string) => setErr({ id, text: t('common:errors.tooLong', { max: LIMITS.letterBody }) });

  // Saved shows only once the store's save went through. Refused (the store undoes it): the draft stays open with the
  // reason and Save, and a switch that was flipped goes back (`revert`, its old value). A newer save decides.
  const save = async (l: InterventionLetter, revert?: Partial<InterventionLetter>) => {
    // Over the letters.body check the sync would fail later: keep the text and say so now.
    if (overLimit(l.body, LIMITS.letterBody)) {
      tooLong(l.id);
      setSaved(false);
      return;
    }
    if (err?.id === l.id) setErr(null);
    const next = { ...l, updatedAt: new Date().toISOString() };
    const fid = state.familyId;
    const mine = ++saveSeq.current;
    setEditing(next);
    editingNow.current = next;
    setSaved(false);
    const refused = await saveFamily(forFamily(fid, (s) => ({ ...s, letters: (s.letters ?? []).some((x) => x.id === l.id) ? (s.letters ?? []).map((x) => (x.id === l.id ? next : x)) : [...(s.letters ?? []), next] })));
    if (mine !== saveSeq.current) return;
    if (refused) {
      if (revert) setEditing((cur) => (cur && cur.id === l.id ? { ...cur, ...revert } : cur));
      setErr({ id: l.id, text: friendlyError(refused) });
      return;
    }
    // Not if it was changed (or closed) while the save was on its way.
    if (editingNow.current === next) setSaved(true);
  };

  const feedback = async () => {
    if (!editing || busyId) return;
    // Feedback stores the letter, and the sync would refuse one over the letters.body check: say so first.
    if (overLimit(editing.body, LIMITS.letterBody)) return tooLong(editing.id);
    if (live && !plus) {
      router.push('/tools/subscription');
      return;
    }
    if (live && !(await ai.request())) return;
    const asked = editing;
    // The family the letter is in: feedback that comes back after a move to another family is dropped.
    const fid = state.familyId;
    // Saved before the read: if it is deleted meanwhile, the feedback must not bring it back.
    const wasStored = (state.letters ?? []).some((x) => x.id === asked.id);
    setBusyId(asked.id);
    setErr(null);
    try {
      const f = await readDocument('letter', { text: asked.body, recipient: asked.recipient }, !live);
      const at = new Date().toISOString();
      const fb = { ...f, at };
      // On the latest text if this letter is still open, else on the stored letter; never reopens the editor.
      const stillOpen = editingNow.current?.id === asked.id;
      // The latest text is what gets stored: over the limit, nothing is stored and the text stays as it is.
      if (stillOpen && editingNow.current && overLimit(editingNow.current.body, LIMITS.letterBody)) return tooLong(asked.id);
      let opened: InterventionLetter | null = null;
      let kept = false;
      // The draft the feedback is stored on, and this save's number: Saved shows only if it went through, is still the
      // latest save, and nothing was typed since. Refused (the store undoes it): the feedback stays on the open draft,
      // with the reason and Save, so Back doesn't lose a new letter.
      const sent = editingNow.current;
      const mine = ++saveSeq.current;
      const refused = await saveFamily(
        forFamily(fid, (s) => {
          const r = withFeedback(s.letters ?? [], editingNow.current, asked, fb, at, wasStored);
          kept = r.letters.some((x) => x.id === asked.id);
          opened = r.open && r.open.id === asked.id ? r.open : null;
          return { ...s, letters: r.letters };
        }),
      );
      const latest = mine === saveSeq.current;
      if (refused && latest) setErr({ id: asked.id, text: friendlyError(refused) });
      // Deleted meanwhile (another device), or another family is open now: nothing to show it on.
      if (stillOpen && kept) {
        const unchanged = editingNow.current === sent;
        const shown: InterventionLetter | null = opened;
        setEditing((cur) => (cur && cur.id === asked.id ? (unchanged && shown ? shown : { ...cur, feedback: fb, updatedAt: at }) : cur));
        if (refused) setSaved(false);
        else if (latest && unchanged) setSaved(true);
      }
    } catch (e) {
      setErr({ id: asked.id, text: e instanceof Error ? e.message : t('failed') });
    } finally {
      setBusyId((cur) => (cur === asked.id ? null : cur));
    }
  };

  const useSuggestion = (quote: string, suggestion: string) => {
    if (!editing || !editing.body.includes(quote)) return;
    // A function, so a $$, $& or $' in the suggestion is written as typed (not read as a replace pattern).
    const body = editing.body.replace(quote, () => suggestion);
    // A longer suggestion could take the letter past what it can hold: keep the text as it is and say so.
    if (overLimit(body, LIMITS.letterBody)) return tooLong(editing.id);
    setEditing({ ...editing, body });
    setSaved(false);
  };

  const remove = async (id: string) => {
    setErr(null);
    const refused = await saveFamily(forFamily(state.familyId, (s) => ({ ...s, letters: (s.letters ?? []).filter((x) => x.id !== id) })));
    // Refused: the letter is still there, and so is the editor with what was typed.
    if (refused) return setErr({ id, text: friendlyError(refused) });
    if (editingNow.current?.id === id) setEditing(null);
  };

  // A removed author's shared letter: the usual delete (the server lets an approver delete it), or its refusal.
  const removeGone = async (id: string) => {
    if (rowBusy) return;
    const fid = state.familyId;
    setErr(null);
    setRowBusy(id);
    const refused = await saveFamily(forFamily(fid, (s) => ({ ...s, letters: (s.letters ?? []).filter((x) => x.id !== id) })));
    setRowBusy((cur) => (cur === id ? null : cur));
    if (refused) setErr({ id, text: friendlyError(refused) });
  };

  // Stop sharing a removed author's letter: only the server can (unshare_letter), since the letter's own update is
  // the author's. Then it leaves this list. In the demo it is turned off on the phone.
  const stopSharing = async (id: string) => {
    if (rowBusy) return;
    const fid = state.familyId;
    setErr(null);
    if (demo) {
      update(forFamily(fid, (s) => ({ ...s, letters: (s.letters ?? []).map((x) => (x.id === id ? { ...x, shareFamily: false, sharePro: false } : x)) })));
      return;
    }
    if (!live || !supabase) return setErr({ id, text: t('auth:errors.network') });
    setRowBusy(id);
    try {
      const { error } = await supabase.rpc('unshare_letter', { p_letter: id });
      if (error) return setErr({ id, text: friendlyError(error.message) });
      setUnshared((u) => (u.includes(id) ? u : [...u, id]));
      void poll({ afterWrite: true });
    } catch (e) {
      setErr({ id, text: friendlyError(e instanceof Error ? e.message : null) });
    } finally {
      setRowBusy((cur) => (cur === id ? null : cur));
    }
  };

  const words = editing ? editing.body.trim().split(/\s+/).filter(Boolean).length : 0;

  if (editing) {
    const f: LetterFeedback | undefined = editing.feedback;
    const set = (patch: Partial<InterventionLetter>) => {
      const next = { ...editing, ...patch };
      // At once, so a save answering before the next draw knows the text changed after it was sent.
      editingNow.current = next;
      setEditing(next);
      setSaved(false);
    };
    return (
      <Screen>
        <Stack.Screen options={{ title: t('editTitle') }} />
        <Field label={t('to')} value={editing.recipient} onChangeText={(v) => set({ recipient: limitTyped(editing.recipient, v, LIMITS.letterRecipient) })} placeholder={t('toPlaceholder')} />
        <Pressable onPress={() => setGuide((g) => !g)} accessibilityRole="button">
          <Row>
            <Ionicons name={guide ? 'chevron-down' : 'chevron-forward'} size={16} color={colors.bridge} />
            <Body style={{ color: colors.bridge, fontWeight: '700' }}>{t('guide.toggle')}</Body>
          </Row>
        </Pressable>
        {guide ? (
          <Card tint={colors.bridgeSoft} style={{ gap: space(2) }}>
            {SECTIONS.map((s, i) => (
              <View key={s} style={{ gap: 2 }}>
                <Body style={{ fontWeight: '700' }}>
                  {i + 1}. {t(`guide.${s}.title`)}
                </Body>
                <Small style={{ color: colors.ink }}>{t(`guide.${s}.body`)}</Small>
              </View>
            ))}
          </Card>
        ) : null}
        <Field value={editing.body} onChangeText={(v) => set({ body: limitTyped(editing.body, v, LIMITS.letterBody) })} multiline placeholder={t('bodyPlaceholder')} style={{ minHeight: 260 }} />
        <Small>{t('words', { count: words, minutes: Math.max(1, Math.round(words / 130)) })}</Small>

        {busyId === editing.id ? (
          <Card style={{ alignItems: 'center', gap: space(2) }}>
            <ActivityIndicator color={colors.bridge} />
            <Small>{t('reading')}</Small>
          </Card>
        ) : (
          <Row style={{ flexWrap: 'wrap', gap: 8 }}>
            <Button title={t('getFeedback')} icon="sparkles" disabled={words < 8 || !!busyId} onPress={feedback} style={{ flexGrow: 1 }} />
            <Button kind={saved ? 'success' : 'secondary'} icon={saved ? 'checkmark' : 'save'} title={saved ? t('saved') : t('save')} onPress={() => save(editing)} style={{ flexGrow: 1 }} />
          </Row>
        )}
        {err && err.id === editing.id ? <Small style={{ color: colors.coralDeep }}>{err.text}</Small> : null}
        {!live ? <Small>{t('demo')}</Small> : null}

        {f ? (
          <Section title={t('fb.title')}>
            <Card style={{ gap: space(2) }}>
              <Row style={{ justifyContent: 'space-between' }}>
                <Pill text={t(`fb.tone.${f.tone}`)} color={TONE_COLOR[f.tone]} />
                <Small>{t('fb.readTime', { minutes: f.readMinutes })}</Small>
              </Row>
              <Body>{f.overall}</Body>
            </Card>
            {f.strengths.length ? (
              <Card tint={colors.sageSoft} style={{ gap: space(1) }}>
                <Label style={{ color: colors.sageDeep }}>{t('fb.strengths')}</Label>
                {f.strengths.map((s) => (
                  <Body key={s}>✓ {s}</Body>
                ))}
              </Card>
            ) : null}
            {f.concerns.map((c) => (
              <Card key={c.quote} style={{ gap: space(1.5) }}>
                <Label style={{ color: colors.coralDeep }}>{c.issue}</Label>
                <Body style={{ textDecorationLine: 'line-through', color: colors.muted }}>“{c.quote}”</Body>
                <Body>→ “{c.suggestion}”</Body>
                {editing.body.includes(c.quote) ? <Button small kind="secondary" icon="swap-horizontal" title={t('fb.use')} onPress={() => useSuggestion(c.quote, c.suggestion)} /> : <Small>{t('fb.used')}</Small>}
              </Card>
            ))}
            {f.missing.length ? (
              <Card tint={colors.sunriseSoft} style={{ gap: space(1) }}>
                <Label style={{ color: colors.sunriseDeep }}>{t('fb.missing')}</Label>
                {f.missing.map((m) => (
                  <Body key={m}>
                    • {t(`guide.${m}.title`)} — <Small style={{ color: colors.ink }}>{t(`guide.${m}.body`)}</Small>
                  </Body>
                ))}
              </Card>
            ) : null}
          </Section>
        ) : null}

        <Section title={t('share.title')}>
          <Card style={{ gap: space(3) }}>
            <Row>
              <View style={{ flex: 1 }}>
                <Body>{t('share.family')}</Body>
                <Small>{t('share.familyHint', { name: loved?.name ?? t('share.lovedOne') })}</Small>
              </View>
              <Switch value={editing.shareFamily} onValueChange={(v) => save({ ...editing, shareFamily: v }, { shareFamily: editing.shareFamily })} accessibilityLabel={t('share.family')} />
            </Row>
            <Row>
              <View style={{ flex: 1 }}>
                <Body>{t('share.pro')}</Body>
                <Small>{t('share.proHint')}</Small>
              </View>
              <Switch value={editing.sharePro} onValueChange={(v) => save({ ...editing, sharePro: v }, { sharePro: editing.sharePro })} accessibilityLabel={t('share.pro')} />
            </Row>
            <Row>
              <View style={{ flex: 1 }}>
                <Body>{t('share.ready')}</Body>
                <Small>{t('share.readyHint')}</Small>
              </View>
              <Switch value={editing.status === 'ready'} onValueChange={(v) => save({ ...editing, status: v ? 'ready' : 'draft' }, { status: editing.status })} accessibilityLabel={t('share.ready')} />
            </Row>
          </Card>
        </Section>
        <Button kind="ghost" title={t('back')} onPress={() => setEditing(null)} />
        {/* Not while its AI read runs. */}
        {letters.some((x) => x.id === editing.id) && busyId !== editing.id ? <ConfirmButton kind="danger" icon="trash-outline" title={t('delete')} message={t('deleteConfirm')} onConfirm={() => remove(editing.id)} /> : null}
      </Screen>
    );
  }

  const row = (l: InterventionLetter, own: boolean) => {
    const a = member(l.authorId);
    const gone = !own && authorGone(l);
    return (
      <Pressable key={l.id} accessibilityRole={own ? 'button' : undefined} onPress={own ? () => { setEditing(l); setSaved(true); setGuide(false); } : undefined}>
        <Card style={{ gap: space(1.5) }}>
          <Row style={{ justifyContent: 'space-between' }}>
            <Row style={{ flex: 1 }}>
              <Avatar member={a} size={28} />
              <View style={{ flex: 1 }}>
                <H2 style={{ fontSize: 15 }}>{t('toName', { name: l.recipient || t('share.lovedOne') })}</H2>
                <Small>{own ? relTime(l.updatedAt) : t('from', { name: gone ? t('common:formerMember') : (a?.name ?? '') })}</Small>
              </View>
            </Row>
            <Pill text={t(`status.${l.status}`)} color={l.status === 'ready' ? colors.sage : colors.muted} />
          </Row>
          <Small numberOfLines={own ? 2 : undefined} style={{ color: colors.ink }}>
            {l.body}
          </Small>
          {l.feedback ? <Pill text={t(`fb.tone.${l.feedback.tone}`)} color={TONE_COLOR[l.feedback.tone]} icon="sparkles" /> : null}
          {gone && approver ? (
            <Row style={{ flexWrap: 'wrap', gap: 8 }}>
              <ConfirmButton icon="eye-off-outline" disabled={!!rowBusy} title={t('stopSharing')} message={t('stopSharingConfirm')} onConfirm={() => void stopSharing(l.id)} />
              <ConfirmButton kind="danger" icon="trash-outline" disabled={!!rowBusy} title={t('delete')} message={t('deleteConfirm')} onConfirm={() => void removeGone(l.id)} />
            </Row>
          ) : null}
          {gone && err?.id === l.id ? <Small style={{ color: colors.coralDeep }}>{err.text}</Small> : null}
        </Card>
      </Pressable>
    );
  };

  return (
    <Screen>
      <Stack.Screen options={{ title: t('title') }} />
      <Intro icon="mail" color={colors.plum}>
        {t('intro')}
      </Intro>
      <Button title={t('new')} icon="create" onPress={startNew} />
      <Section title={t('mine')}>{mine.length ? mine.map((l) => row(l, true)) : <Empty icon="mail-outline" title={t('empty.title')} body={t('empty.body')} />}</Section>
      {shared.length ? <Section title={t('shared')}>{shared.map((l) => row(l, false))}</Section> : null}
      <Small>{t('privacy')}</Small>
    </Screen>
  );
}
