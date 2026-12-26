import { BoundaryReflection } from '@/components/BoundaryReflection';
import { Ionicons } from '@expo/vector-icons';
import { Stack } from 'expo-router';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, View } from 'react-native';
import { ConfirmButton } from '@/components/ConfirmButton';
import { Avatar, Body, Button, Card, Chips, Field, H2, Intro, Label, Pill, Progress, Row, Screen, Section, Sheet, Small } from '@/components/ui';
import { canManageFamily } from '@/lib/scores';
import { supabase } from '@/lib/supabase';
import { dayKey } from '@/lib/dates';
import { friendlyError } from '@/lib/errors';
import { uid } from '@/lib/id';
import { withNewRow } from '@/lib/newRow';
import { answeringMembers, boundaryAlignment, pct } from '@/lib/scores';
import { useFamily } from '@/store/FamilyStore';
import { colors, space } from '@/theme';
import type { Boundary, BoundaryCategory } from '@/types';

const CATS: readonly BoundaryCategory[] = ['money', 'home', 'substances', 'communication', 'safety', 'treatment'];
const CAT_ICON: Record<BoundaryCategory, React.ComponentProps<typeof Ionicons>['name']> = { money: 'wallet', home: 'home', substances: 'wine', communication: 'chatbubbles', safety: 'shield', treatment: 'medkit' };

// Template text lives in the boundaries namespace (templates.<cat>.if / .then) so it is
// copied into the user's boundary in their own language.
const TEMPLATES: readonly BoundaryCategory[] = ['money', 'substances', 'communication', 'treatment', 'home', 'safety'];

export default function Boundaries() {
  const { t } = useTranslation('boundaries');
  const { state, me, member, mode, refresh, update, save: saveEdit } = useFamily();
  const [open, setOpen] = useState(false);
  const [cat, setCat] = useState<BoundaryCategory>('communication');
  const [ifText, setIf] = useState('');
  const [thenText, setThen] = useState('');
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  // Holds off a second tap made before the re-render that disables the button.
  const inFlight = useRef(false);
  // One id across tries: a save can land and lose its answer, and trying again must not add a second row.
  const newId = useRef<string | null>(null);
  // Whose answers count: people who can answer for themselves (not removed members or no-account placeholders).
  const people = answeringMembers(state);
  const align = boundaryAlignment(state);
  const canAnswer = me.role !== 'professional';

  const answer = (b: Boundary, a: 'agree' | 'discuss') =>
    update((s) => {
      const alreadyOnAgenda = s.agenda.some((x) => !x.done && x.source === 'boundary' && x.text.includes(b.ifText));
      return {
        ...s,
        boundaries: s.boundaries.map((x) => (x.id === b.id ? { ...x, agreements: { ...x.agreements, [me.id]: a } } : x)),
        agenda:
          a === 'discuss' && !alreadyOnAgenda
            ? [...s.agenda, { id: uid(), text: t('agendaItem', { if: b.ifText, then: b.thenText }), addedBy: me.id, done: false, source: 'boundary' as const }]
            : s.agenda,
      };
    });

  // The one just logged here can be taken back: a slip reaches the family's practice for a week.
  const [justLogged, setJustLogged] = useState<{ id: string; day: string; held: boolean; saved: Promise<string | null> } | null>(null);
  const [undoFailed, setUndoFailed] = useState<string | null>(null);
  const log = (b: Boundary, held: boolean) => {
    const day = dayKey();
    setUndoFailed(null);
    const saved = saveEdit((s) => ({ ...s, boundaries: s.boundaries.map((x) => (x.id === b.id ? { ...x, log: [...x.log, { day, held }] } : x)) }));
    const entry = { id: b.id, day, held, saved };
    setJustLogged(entry);
    // Refused, it was never logged: nothing to take back.
    void saved.then((refused) => { if (refused) setJustLogged((now) => (now === entry ? null : now)); });
  };
  const undoLog = async () => {
    const entry = justLogged;
    if (!entry) return;
    setJustLogged(null);
    setUndoFailed(null);
    // The latest one that matches, as undo_boundary_log does. Off this phone's list at once: logged again before the read
    // back, a list still holding it would put it back on the server (merge_boundary_log adds what a phone holds extra).
    const without = (log: Boundary['log']) => {
      const at = log.map((l) => l.day === entry.day && l.held === entry.held).lastIndexOf(true);
      return at < 0 ? log : log.filter((_, i) => i !== at);
    };
    update((s) => ({ ...s, boundaries: s.boundaries.map((x) => (x.id === entry.id ? { ...x, log: without(x.log) } : x)) }));
    if (mode !== 'synced' || !supabase) return;
    // After its own save: taken back before it lands, there's nothing there yet to take back. Refused, it never landed,
    // and an earlier entry just like it must stay.
    if (await entry.saved) return;
    // The log only grows through a normal save (two parents logging at once both stay), so this goes through the server.
    const { error } = await supabase.rpc('undo_boundary_log', { p_boundary: entry.id, p_day: entry.day, p_held: entry.held }).then((r) => r, (e: unknown) => ({ error: { message: String(e) } }));
    if (error) {
      setJustLogged(entry);
      setUndoFailed(entry.id);
    }
    await refresh().catch(() => {});
  };

  const save = () => {
    if (!ifText.trim() || !thenText.trim() || inFlight.current) return;
    const b: Boundary = { id: (newId.current ??= uid()), ownerId: me.id, category: cat, ifText: ifText.trim(), thenText: thenText.trim(), agreements: { [me.id]: 'agree' }, log: [] };
    inFlight.current = true;
    setSaving(true);
    setFailed(null);
    // The sheet stays until the answer: a refused save keeps what was typed and says why.
    void saveEdit((s) => {
      const boundaries = withNewRow(s.boundaries, b, { keep: ['agreements', 'log'] });
      return boundaries === s.boundaries ? s : { ...s, boundaries };
    }).then((refused) => {
      inFlight.current = false;
      setSaving(false);
      if (refused) return setFailed(friendlyError(refused));
      setOpen(false);
      clearForm();
    });
  };

  const clearForm = () => {
    newId.current = null;
    setIf('');
    setThen('');
  };
  // Back on the list after a lost answer: it saved, so the form starts fresh and the next entry gets its own id.
  const openSheet = () => {
    if (state.boundaries.some((x) => x.id === newId.current)) clearForm();
    setOpen(true);
  };

  return (
    <Screen>
      <Stack.Screen options={{ title: t('title') }} />
      <Intro icon="shield-checkmark" color={colors.plum}>
        {t('intro.before')}<Body style={{ fontWeight: '800' }}>{t('intro.bold')}</Body>{t('intro.after')}
      </Intro>
      <Card>
        <Row style={{ justifyContent: 'space-between' }}>
          <Label>{t('alignment')}</Label>
          <H2 style={{ color: colors.plumDeep }}>{pct(align)}</H2>
        </Row>
        <View style={{ marginTop: space(2) }}>
          <Progress value={align ?? 0} color={colors.plum} />
        </View>
      </Card>
      <Button title={t('propose')} icon="add" onPress={openSheet} />

      <Section title={t('ourBoundaries', { n: state.boundaries.length })}>
        {state.boundaries.map((b) => {
          const owner = member(b.ownerId);
          const mine = b.agreements[me.id];
          const held = b.log.filter((l) => l.held).length;
          return (
            <Card key={b.id} style={{ gap: space(3) }}>
              {/* Wraps: with Easy view's bigger text or a long name, "Proposed by…" goes under the tag. */}
              <Row wrap style={{ justifyContent: 'space-between' }}>
                <Pill text={t(`categories.${b.category}`)} icon={CAT_ICON[b.category]} color={colors.plum} />
                <Small style={{ flexShrink: 1 }}>{t('proposedBy', { name: owner?.name })}</Small>
              </Row>
              <Body style={{ fontSize: 16, lineHeight: 23 }}>
                <Body style={{ fontWeight: '800', color: colors.plumDeep }}>{t('ifWord')}</Body>
                {b.ifText}
                <Body style={{ fontWeight: '800', color: colors.plumDeep }}>{'\n'}{t('thenWord')}</Body>
                {b.thenText.replace(/[.!?\s]+$/, '')}.
              </Body>
              <Row style={{ flexWrap: 'wrap', gap: 6 }}>
                {people.map((p) => {
                  const a = b.agreements[p.id];
                  return (
                    <Row key={p.id} style={{ gap: 4 }}>
                      <Avatar member={p} size={22} />
                      <Ionicons name={a === 'agree' ? 'checkmark-circle' : a === 'discuss' ? 'chatbubble-ellipses' : 'ellipse-outline'} size={16} color={a === 'agree' ? colors.sage : a === 'discuss' ? colors.sunrise : colors.muted} />
                    </Row>
                  );
                })}
              </Row>
              {canAnswer ? (
                <Row style={{ flexWrap: 'wrap', gap: 8 }}>
                  <Button small kind={mine === 'agree' ? 'success' : 'secondary'} icon="checkmark" title={mine === 'agree' ? t('iAgree') : t('agree')} onPress={() => answer(b, 'agree')} />
                  <Button small kind={mine === 'discuss' ? 'danger' : 'secondary'} icon="chatbubbles" title={t('discuss')} onPress={() => answer(b, 'discuss')} />
                </Row>
              ) : null}
              <View style={{ borderTopWidth: 1, borderTopColor: colors.line, paddingTop: space(3), gap: 8 }}>
                <Small>{t('followThrough', { held, count: b.log.length })}</Small>
                <Row style={{ gap: 8, flexWrap: 'wrap' }}>
                  <Pressable accessibilityRole="button" accessibilityLabel={t('heldIt')} onPress={() => log(b, true)}>
                    <Pill text={t('heldIt')} icon="thumbs-up" color={colors.sage} />
                  </Pressable>
                  <Pressable accessibilityRole="button" accessibilityLabel={t('didntHold')} onPress={() => log(b, false)}>
                    <Pill text={t('didntHold')} icon="refresh" color={colors.coral} />
                  </Pressable>
                  {justLogged?.id === b.id ? (
                    <Pressable accessibilityRole="button" accessibilityLabel={t('undoLog')} onPress={() => void undoLog()}>
                      <Pill text={t('undoLog')} icon="arrow-undo" color={colors.muted} />
                    </Pressable>
                  ) : null}
                </Row>
                {undoFailed === b.id ? <Small style={{ color: colors.coralDeep }}>{t('undoFailed')}</Small> : null}
                {b.ownerId === me.id || canManageFamily(me, state.members) ? (
                  <ConfirmButton icon="trash" title={t('common:actions.remove')} message={t('removeConfirm')} onConfirm={() => update((s) => ({ ...s, boundaries: s.boundaries.filter((x) => x.id !== b.id) }))} />
                ) : null}
              </View>
            </Card>
          );
        })}
      </Section>

      <Sheet visible={open} onClose={() => { if (!saving) { setOpen(false); setFailed(null); } }} title={t('propose')}>
        {open && <BoundaryReflection />}
        <Label>{t('startFromTemplate')}</Label>
        <View style={{ gap: 8 }}>
          {(['noFinancialHelp', 'noCash'] as const).map((key) => (
            <Pressable key={key} accessibilityRole="button" onPress={() => {
              setCat('money');
              setIf(t('templates.money.if'));
              setThen(t(key));
            }}>
              <Card style={{ padding: space(3) }}>
                <Small style={{ color: colors.ink }}>{t('templateLine', { if: t('templates.money.if'), then: t(key) })}</Small>
              </Card>
            </Pressable>
          ))}
          {TEMPLATES.map((c) => (
            <Pressable key={c} accessibilityRole="button" onPress={() => { setCat(c); setIf(t(`templates.${c}.if`)); setThen(t(`templates.${c}.then`)); }}>
              <Card style={{ padding: space(3) }}>
                <Small style={{ color: colors.ink }}>
                  {t('templateLine', { if: t(`templates.${c}.if`), then: t(`templates.${c}.then`) })}
                </Small>
              </Card>
            </Pressable>
          ))}
        </View>
        <Label>{t('category')}</Label>
        <Chips options={CATS} value={cat} onChange={setCat} labels={Object.fromEntries(CATS.map((c) => [c, t(`categories.${c}`)]))} />
        <Field label={t('ifLabel')} value={ifText} onChangeText={setIf} placeholder={t('ifPlaceholder')} />
        <Field label={t('thenLabel')} value={thenText} onChangeText={setThen} placeholder={t('thenPlaceholder')} />
        <Small>{t('tip')}</Small>
        {failed ? <Small style={{ color: colors.coralDeep }}>{failed}</Small> : null}
        <Button title={saving ? t('common:actions.oneMoment') : t('sendForAgreement')} onPress={save} disabled={saving || !ifText.trim() || !thenText.trim()} />
      </Sheet>
    </Screen>
  );
}
