import { Ionicons } from '@expo/vector-icons';
import { Stack, router, useLocalSearchParams } from 'expo-router';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, Text, View } from 'react-native';
import { parseAmount } from '@/components/amount';
import { useTogether } from '@/components/together/useTogether';
import { Avatar, Body, Button, Card, Empty, Field, H2, Intro, type IconName, Label, Pill, Row, Screen, Section, Small } from '@/components/ui';
import { money, relTime } from '@/lib/dates';
import { friendlyError } from '@/lib/errors';
import { uid } from '@/lib/id';
import { centsAmount, clip } from '@/lib/limits';
import { asksSince, currentPact } from '@/lib/together';
import { useFamily } from '@/store/FamilyStore';
import { colors, radius, space, textColor } from '@/theme';
import { ASK_KINDS, PACT_ANSWER_KINDS, type AskKind, type AskResponse, type PactAnswerKind } from '@/types';
import { ChoicePressable } from '@/components/ChoicePressable';

const KIND_ICON: Record<AskKind, IconName> = { money: 'cash', housing: 'home', ride: 'car', bills: 'receipt', legal: 'hammer', help: 'heart', other: 'ellipsis-horizontal-circle' };
const RESPONSES: AskResponse[] = ['holding', 'family', 'yes', 'struggling'];
const RESPONSE_COLOR: Record<AskResponse, string> = { holding: colors.sage, family: colors.plum, yes: colors.sunrise, struggling: colors.coral };

/** "Before you say yes": ten seconds with the family's plan before answering the loved one. */
export default function BeforeYouSayYes() {
  const { t } = useTranslation('together');
  const { state, me, member, save: saveFamily } = useFamily();
  const { lovedName, helper } = useTogether();
  const params = useLocalSearchParams<{ kind?: string }>();
  const [kind, setKind] = useState<AskKind | null>(ASK_KINDS.includes(params.kind as AskKind) ? (params.kind as AskKind) : null);
  const [note, setNote] = useState('');
  const [amount, setAmount] = useState('');
  const [amountErr, setAmountErr] = useState(false);
  const [response, setResponse] = useState<AskResponse | null>(null);
  const [saved, setSaved] = useState<{ kind: AskKind; response: AskResponse } | null>(null);
  // Saving waits for the store: a refused ask keeps the form, with the reason, for Save again.
  const [saving, setSaving] = useState(false);
  const savingNow = useRef(false);
  const [saveErr, setSaveErr] = useState<string | null>(null);
  // One id for the ask being saved: a refused save can still have inserted it, so Save again updates that row.
  const askId = useRef<string | null>(null);
  const pact = currentPact(state);

  if (!helper) {
    return (
      <Screen>
        <Stack.Screen options={{ title: t('ask.title') }} />
        <Empty icon="hand-left" title={t('ask.title')} body={t('check.helpersOnly', { name: lovedName })} />
      </Screen>
    );
  }

  const answer = kind && (PACT_ANSWER_KINDS as string[]).includes(kind) ? pact?.body.answers[kind as PactAnswerKind]?.trim() : undefined;
  const words = kind ? state.scripts.filter((s) => s.kind === kind) : [];
  const withAmount = kind === 'money' || kind === 'bills' || kind === 'legal';
  const recent = [...asksSince(state, 30)].sort((a, b) => b.createdAt.localeCompare(a.createdAt)).slice(0, 12);

  const save = async () => {
    if (!kind || !response || savingNow.current) return;
    // Optional, but a typed amount must be one the column takes (0.01 to 99,999,999.99): else keep it and say so.
    const n = withAmount && amount.trim() ? centsAmount(parseAmount(amount)) : undefined;
    if (n === null) return setAmountErr(true);
    savingNow.current = true;
    setSaving(true);
    setSaveErr(null);
    const id = (askId.current ??= uid());
    const refused = await saveFamily((s) => {
      const kept = s.asks.find((a) => a.id === id);
      const ask = { id, memberId: me.id, kind, note: clip(note.trim(), 500), amount: n, response, createdAt: kept?.createdAt ?? new Date().toISOString() };
      return { ...s, asks: kept ? s.asks.map((a) => (a.id === id ? ask : a)) : [...s.asks, ask] };
    });
    savingNow.current = false;
    setSaving(false);
    if (refused) {
      setSaveErr(friendlyError(refused));
      return;
    }
    askId.current = null;
    setSaved({ kind, response });
    setKind(null);
    setNote('');
    setAmount('');
    setAmountErr(false);
    setResponse(null);
  };
  const practice = (line: string) => router.push({ pathname: '/tools/rehearse', params: { topic: clip(line, 600) } });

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
              <ChoicePressable key={k} accessibilityRole="radio" aria-checked={on} onPress={() => { setKind(k); setSaved(null); setSaveErr(null); }} style={[styles.kind, on && { borderColor: colors.plum, backgroundColor: colors.plumSoft }]}>
                <Ionicons name={KIND_ICON[k]} size={20} color={on ? colors.plum : colors.muted} />
                <Text style={[styles.kindText, on && { color: colors.plumDeep }]}>{t(`ask.kinds.${k}`)}</Text>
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
                      <Text style={[styles.responseTitle, on && { color: textColor(RESPONSE_COLOR[r]) }]}>{t(`ask.responses.${r}.title`)}</Text>
                      <Small>{t(`ask.responses.${r}.desc`)}</Small>
                    </View>
                  </ChoicePressable>
                );
              })}
            </View>
          </Section>
          {saveErr ? <Small style={{ color: colors.coralDeep }}>{saveErr}</Small> : null}
          <Button icon="people" title={saving ? t('common:actions.oneMoment') : t('ask.save')} disabled={!response || saving} onPress={save} />
        </>
      ) : null}

      <Section title={t('ask.recent')}>
        {recent.length === 0 ? (
          <Small>{t('ask.none')}</Small>
        ) : (
          recent.map((a) => (
            <Card key={a.id} style={{ flexDirection: 'row', gap: space(3), alignItems: 'center' }}>
              <Avatar member={member(a.memberId)} size={30} />
              <View style={{ flex: 1, gap: 2 }}>
                <H2 style={{ fontSize: 14 }}>
                  {t(`ask.kinds.${a.kind}`)}
                  {a.amount ? ` · ${money(a.amount)}` : ''}
                </H2>
                {a.note ? <Small numberOfLines={2}>{a.note}</Small> : null}
                <Small>
                  {t('ask.asked', { name: member(a.memberId)?.name ?? '' })} · {relTime(a.createdAt)}
                </Small>
              </View>
              <Pill text={t(`ask.responseShort.${a.response}`)} color={RESPONSE_COLOR[a.response]} />
            </Card>
          ))
        )}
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
