import { Ionicons } from '@expo/vector-icons';
import { Stack } from 'expo-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Pressable, View } from 'react-native';
import { Avatar, Body, Button, Card, Chips, Field, H2, Intro, Label, Pill, Progress, Row, Screen, Section, Sheet, Small } from '@/components/ui';
import { dayKey } from '@/lib/dates';
import { friendlyError } from '@/lib/errors';
import { uid } from '@/lib/id';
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
  const { state, me, member, update, save: saveFamily } = useFamily();
  const [open, setOpen] = useState(false);
  const [cat, setCat] = useState<BoundaryCategory>('communication');
  const [ifText, setIf] = useState('');
  const [thenText, setThen] = useState('');
  // Saving waits for the store: a refused save keeps the sheet and what was typed, with the reason.
  const [saving, setSaving] = useState(false);
  const [saveErr, setSaveErr] = useState<string | null>(null);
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

  const log = (b: Boundary, held: boolean) =>
    update((s) => ({ ...s, boundaries: s.boundaries.map((x) => (x.id === b.id ? { ...x, log: [...x.log, { day: dayKey(), held }] } : x)) }));

  const save = async () => {
    if (!ifText.trim() || !thenText.trim() || saving) return;
    const b: Boundary = { id: uid(), ownerId: me.id, category: cat, ifText: ifText.trim(), thenText: thenText.trim(), agreements: { [me.id]: 'agree' }, log: [] };
    setSaving(true);
    setSaveErr(null);
    const refused = await saveFamily((s) => ({ ...s, boundaries: [...s.boundaries, b] }));
    setSaving(false);
    if (refused) return setSaveErr(friendlyError(refused));
    setOpen(false);
    setIf('');
    setThen('');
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
      <Button title={t('propose')} icon="add" onPress={() => setOpen(true)} />

      <Section title={t('ourBoundaries', { n: state.boundaries.length })}>
        {state.boundaries.map((b) => {
          const owner = member(b.ownerId);
          const mine = b.agreements[me.id];
          const held = b.log.filter((l) => l.held).length;
          return (
            <Card key={b.id} style={{ gap: space(3) }}>
              <Row style={{ justifyContent: 'space-between' }}>
                <Pill text={t(`categories.${b.category}`)} icon={CAT_ICON[b.category]} color={colors.plum} />
                <Small>{t('proposedBy', { name: owner?.name })}</Small>
              </Row>
              <Body style={{ fontSize: 16, lineHeight: 23 }}>
                <Body style={{ fontWeight: '800', color: colors.plumDeep }}>{t('ifWord')}</Body>
                {b.ifText}
                <Body style={{ fontWeight: '800', color: colors.plumDeep }}>{'\n'}{t('thenWord')}</Body>
                {b.thenText}.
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
                </Row>
              </View>
            </Card>
          );
        })}
      </Section>

      <Sheet visible={open} onClose={() => { setOpen(false); setSaveErr(null); }} title={t('propose')}>
        <Label>{t('startFromTemplate')}</Label>
        <View style={{ gap: 8 }}>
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
        {saveErr ? <Small style={{ color: colors.coralDeep }}>{saveErr}</Small> : null}
        <Button title={saving ? t('common:actions.oneMoment') : t('sendForAgreement')} onPress={save} disabled={!ifText.trim() || !thenText.trim() || saving} />
      </Sheet>
    </Screen>
  );
}
