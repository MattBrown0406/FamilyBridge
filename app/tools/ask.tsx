import { Ionicons } from '@expo/vector-icons';
import { Stack, router, useLocalSearchParams } from 'expo-router';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, Text, View } from 'react-native';
import { parseAmount } from '@/components/amount';
import { ConfirmButton } from '@/components/ConfirmButton';
import { useTogether } from '@/components/together/useTogether';
import { useEasyView } from '@/components/EasyView';
import { Avatar, Body, Button, Card, Empty, Field, H2, Intro, type IconName, Label, Pill, Row, Screen, Section, Small, TextCol } from '@/components/ui';
import { money, relTime } from '@/lib/dates';
import { carryText } from '@/lib/talk';
import { friendlyError } from '@/lib/errors';
import { uid } from '@/lib/id';
import { centsAmount, clip } from '@/lib/limits';
import { asksSince, currentPact } from '@/lib/together';
import { useFamily } from '@/store/FamilyStore';
import { colors, radius, space, textColor } from '@/theme';
import { ASK_KINDS, PACT_ANSWER_KINDS, type AskKind, type AskResponse, type PactAnswerKind } from '@/types';
import { ChoicePressable } from '@/components/ChoicePressable';
import { noteGoodMoment } from '@/lib/ratingPrompt';

const KIND_ICON: Record<AskKind, IconName> = { money: 'cash', housing: 'home', ride: 'car', bills: 'receipt', legal: 'hammer', help: 'heart', other: 'ellipsis-horizontal-circle' };
const RESPONSES: AskResponse[] = ['holding', 'family', 'yes', 'struggling'];
const RESPONSE_COLOR: Record<AskResponse, string> = { holding: colors.sage, family: colors.plum, yes: colors.sunrise, struggling: colors.coral };

/** "Before you say yes": ten seconds with the family's plan before answering the loved one. */
export default function BeforeYouSayYes() {
  const { t } = useTranslation('together');
  const { state, me, member, mode, save: saveEdit } = useFamily();
  // Easy view: the choices' words grow with the rest of the screen.
  const { scale: z } = useEasyView();
  const askRow = useRef<string | null>(null);
  const { lovedName, helper } = useTogether();
  const params = useLocalSearchParams<{ kind?: string }>();
  const [kind, setKind] = useState<AskKind | null>(ASK_KINDS.includes(params.kind as AskKind) ? (params.kind as AskKind) : null);
  const [note, setNote] = useState('');
  const [amount, setAmount] = useState('');
  const [amountErr, setAmountErr] = useState(false);
  const [response, setResponse] = useState<AskResponse | null>(null);
  const [saved, setSaved] = useState<{ kind: AskKind; response: AskResponse } | null>(null);
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  const [removeFailed, setRemoveFailed] = useState<string | null>(null);
  // Holds off a second tap made before the re-render that disables the button.
  const inFlight = useRef(false);
  const pact = currentPact(state);

  if (!helper) {
    return (
      <Screen>
        <Stack.Screen options={{ title: t('ask.title') }} />
        <Empty icon="hand-left" title={t('ask.title')} body={t('ask.helpersOnly', { name: lovedName })} />
      </Screen>
    );
  }

  const answer = kind && (PACT_ANSWER_KINDS as string[]).includes(kind) ? pact?.body.answers[kind as PactAnswerKind]?.trim() : undefined;
  const words = kind ? state.scripts.filter((s) => s.kind === kind) : [];
  const withAmount = kind === 'money' || kind === 'bills' || kind === 'legal';
  const recent = [...asksSince(state, 30)].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 12);

  const save = () => {
    if (!kind || !response || inFlight.current) return;
    // Optional, but a typed amount must be one the column takes (0.01 to 99,999,999.99): else keep it and say so.
    const n = withAmount && amount.trim() ? centsAmount(parseAmount(amount)) : undefined;
    if (n === null) return setAmountErr(true);
    inFlight.current = true;
    setSaving(true);
    setFailed(null);
    // One id across tries: a save can land and lose its answer.
    if (state.asks.some((x) => x.id === askRow.current && (x.kind !== kind || x.response !== response || x.note !== clip(note.trim(), 500) || x.amount !== n))) askRow.current = null;
    const askId = (askRow.current ??= uid());
    void saveEdit((s) => ({ ...s, asks: [...s.asks.filter((x) => x.id !== askId), { id: askId, memberId: me.id, kind, note: clip(note.trim(), 500), amount: n, response, createdAt: new Date().toISOString() }] })).then((refused) => {
      inFlight.current = false;
      setSaving(false);
      // "Logged" only once it has: a refused save was taken back, and what was typed stays to try again.
      if (refused) return setFailed(friendlyError(refused));
      askRow.current = null;
      // Holding the family's line, or bringing it to the family: a good moment to ask for a rating (rarely, see ratingPrompt).
      if (response === 'holding' || response === 'family') void noteGoodMoment(mode === 'synced');
      setSaved({ kind, response });
      setKind(null);
      setNote('');
      setAmount('');
      setAmountErr(false);
      setResponse(null);
    });
  };
  // A mistaken entry can be taken back by whoever logged it.
  const removeMine = async (id: string) => {
    setRemoveFailed(null);
    const refused = await saveEdit((s) => ({ ...s, asks: s.asks.filter((x) => !(x.id === id && x.memberId === me.id)) }));
    if (refused) return setRemoveFailed(friendlyError(refused));
    if (askRow.current === id) askRow.current = null;
    setSaved(null);
  };
  const practice = (line: string) => router.push({ pathname: '/tools/rehearse', params: { topic: carryText(clip(line, 600)) } });

  return (
    <Screen>
      <Stack.Screen options={{ title: t('ask.title') }} />
      <Intro icon="hand-left" color={colors.plum}>{t('ask.intro', { name: lovedName })}</Intro>

      {saved ? (
        <Card tint={colors.sageSoft} style={{ gap: space(2) }}>
          <Row>
            <Ionicons name="checkmark-circle" size={22} color={colors.sage} />
            <Body style={{ flex: 1 }}>{t('ask.saved')}</Body>
          </Row>
          {saved.kind === 'money' && saved.response === 'family' ? (
            <Button small kind="secondary" icon="wallet" title={t('ask.moneyVote')} onPress={() => router.push('/tools/finances')} />
          ) : null}
        </Card>
      ) : null}

      <Section title={t('ask.what', { name: lovedName })}>
        <View style={styles.kinds} accessibilityRole="radiogroup">
          {ASK_KINDS.map((k) => {
            const on = kind === k;
            return (
              <ChoicePressable key={k} accessibilityRole="radio" aria-checked={on} onPress={() => { setKind(k); setSaved(null); setFailed(null); }} style={[styles.kind, on && { borderColor: colors.plum, backgroundColor: colors.plumSoft }]}>
                <Ionicons name={KIND_ICON[k]} size={20} color={on ? colors.plum : colors.muted} />
                <Text style={[styles.kindText, z > 1 && { fontSize: 13 * z }, on && { color: colors.plumDeep }]}>{t(`ask.kinds.${k}`)}</Text>
              </ChoicePressable>
            );
          })}
        </View>
      </Section>

      {kind ? (
        <>
          <Field label={t('ask.note')} placeholder={t('ask.notePlaceholder')} value={note} onChangeText={setNote} maxLength={500} />
          {withAmount ? (
            <Field
              label={t('ask.amount')}
              value={amount}
              onChangeText={(v) => {
                setAmount(v);
                setAmountErr(false);
              }}
              keyboardType="decimal-pad"
              placeholder="$0"
            />
          ) : null}
          {withAmount && amountErr ? <Small style={{ color: colors.coralDeep }}>{t('common:errors.amountRange')}</Small> : null}

          <Card tint={colors.plumSoft} style={{ gap: space(2) }}>
            <Label>{t('ask.ourAnswer')}</Label>
            <Body style={{ fontWeight: answer ? '700' : '400' }}>{answer || t('ask.noAnswer')}</Body>
          </Card>

          <Card style={{ gap: space(2.5) }}>
            <Label>{t('ask.ourWords')}</Label>
            {(words.length ? words.map((w) => ({ id: w.id, text: `“${w.words}”` })) : [{ id: 'default', text: t('ask.defaultWords') }]).map((w) => (
              <View key={w.id} style={{ gap: 6 }}>
                <Body style={{ fontStyle: 'italic' }}>{w.text}</Body>
                <Button small kind="ghost" icon="chatbubbles" title={t('ask.practice')} onPress={() => practice(w.text)} />
              </View>
            ))}
          </Card>

          <Section title={t('ask.howRespond')}>
            <View style={{ gap: 8 }} accessibilityRole="radiogroup">
              {RESPONSES.map((r) => {
                const on = response === r;
                return (
                  <ChoicePressable key={r} accessibilityRole="radio" aria-checked={on} onPress={() => setResponse(r)} style={[styles.response, on && { borderColor: RESPONSE_COLOR[r], backgroundColor: `${RESPONSE_COLOR[r]}14` }]}>
                    <View style={[styles.dot, on && { borderColor: RESPONSE_COLOR[r], backgroundColor: RESPONSE_COLOR[r] }]} />
                    <View style={{ flex: 1 }}>
                      <Text style={[styles.responseTitle, z > 1 && { fontSize: 15 * z }, on && { color: textColor(RESPONSE_COLOR[r]) }]}>{t(`ask.responses.${r}.title`)}</Text>
                      <Small>{t(`ask.responses.${r}.desc`)}</Small>
                    </View>
                  </ChoicePressable>
                );
              })}
            </View>
          </Section>
          {failed ? <Small style={{ color: colors.coralDeep }}>{failed}</Small> : null}
          <Button icon="people" title={saving ? t('common:actions.oneMoment') : t('ask.save')} disabled={!response || saving} onPress={save} />
        </>
      ) : null}

      <Section title={t('ask.recent')}>
        {recent.length === 0 ? (
          <Small>{t('ask.none')}</Small>
        ) : (
          recent.map((a) => (
            <Card key={a.id} style={{ flexDirection: 'row', flexWrap: 'wrap', rowGap: 6, gap: space(3), alignItems: 'center' }}>
              <Avatar member={member(a.memberId)} size={30} />
              <TextCol style={{ gap: 2 }}>
                <H2 style={{ fontSize: 14 }}>
                  {t(`ask.kinds.${a.kind}`)}
                  {a.amount ? ` · ${money(a.amount)}` : ''}
                </H2>
                {a.note ? <Small numberOfLines={2}>{a.note}</Small> : null}
                <Small>
                  {t('ask.asked', { name: member(a.memberId)?.name ?? '' })} · {relTime(a.createdAt)}
                </Small>
                {a.memberId === me.id ? (
                  <ConfirmButton title={t('ask.removeMine')} message={t('ask.removeMineConfirm')} confirmTitle={t('common:actions.remove')} icon="trash" onConfirm={() => removeMine(a.id)} />
                ) : null}
              </TextCol>
              <Pill text={t(`ask.responseShort.${a.response}`)} color={RESPONSE_COLOR[a.response]} />
            </Card>
          ))
        )}
        {removeFailed ? <Small style={{ color: colors.coralDeep }}>{removeFailed}</Small> : null}
      </Section>
    </Screen>
  );
}

const styles = StyleSheet.create({
  kinds: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  kind: { flexGrow: 1, flexBasis: '30%', alignItems: 'center', gap: 6, paddingVertical: space(3), paddingHorizontal: space(2), borderRadius: radius.md, borderWidth: 1, borderColor: colors.line, backgroundColor: colors.card },
  kindText: { fontSize: 13, fontWeight: '700', color: colors.ink, textAlign: 'center' },
  response: { flexDirection: 'row', alignItems: 'center', gap: space(3), borderWidth: 1, borderColor: colors.line, borderRadius: radius.md, padding: space(3.5), backgroundColor: colors.card },
  responseTitle: { fontSize: 15, fontWeight: '800', color: colors.ink },
  dot: { width: 18, height: 18, borderRadius: 9, borderWidth: 2, borderColor: colors.line },
});
