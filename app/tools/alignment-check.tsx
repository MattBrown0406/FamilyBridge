import { Stack, router } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { StyleSheet, Switch, Text, View } from 'react-native';
import { useTogether } from '@/components/together/useTogether';
import { Body, Button, Card, Empty, Field, H2, Intro, Progress, Row, Screen, Small } from '@/components/ui';
import { friendlyError } from '@/lib/errors';
import { uid } from '@/lib/id';
import { clip } from '@/lib/limits';
import { alignmentQuestions, checkTakers, myResponse } from '@/lib/together';
import { useFamily } from '@/store/FamilyStore';
import { colors, radius, space } from '@/theme';
import { ChoicePressable } from '@/components/ChoicePressable';

const OPTIONS = [1, 2, 3, 4, 5] as const;

/** The monthly Alignment Check: private answers, one question at a time. */
export default function AlignmentCheck() {
  const { t } = useTranslation('together');
  const { state, me, save: saveFamily } = useFamily();
  const { lovedName, helper, round, demo } = useTogether();
  const questions = alignmentQuestions(state.stage);
  const mine = myResponse(state, me.id, round);
  const [answers, setAnswers] = useState<Record<string, number>>(mine?.answers ?? {});
  const [need, setNeed] = useState(mine?.need ?? '');
  const [shareNeed, setShareNeed] = useState(mine?.shareNeed ?? false);
  const [step, setStep] = useState(0);
  // Saving waits for the store: a refused answer stays here, with the reason, for Save again.
  const [saving, setSaving] = useState(false);
  const savingNow = useRef(false);
  const [saveErr, setSaveErr] = useState<string | null>(null);
  // A save that answers after they left the check doesn't pull them back to the results.
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const takers = checkTakers(state, demo).length;

  if (!helper) {
    return (
      <Screen>
        <Stack.Screen options={{ title: t('check.title') }} />
        <Empty icon="people" title={t('check.title')} body={t('check.helpersOnly', { name: lovedName })} />
      </Screen>
    );
  }

  const total = questions.length + 1;
  const q = questions[step];
  const choose = (v: number) => {
    setAnswers((a) => ({ ...a, [q.key]: v }));
    // Advance once from the question answered: a double tap or a quick change doesn't skip the next one.
    const answered = step;
    setTimeout(() => setStep((s) => (s === answered ? Math.min(s + 1, total - 1) : s)), 180);
  };
  const save = async () => {
    if (savingNow.current) return;
    savingNow.current = true;
    setSaving(true);
    setSaveErr(null);
    const now = new Date().toISOString();
    const refused = await saveFamily((s) => {
      const existing = s.alignment.find((r) => r.memberId === me.id && r.round === round);
      const next = { id: existing?.id ?? uid(), memberId: me.id, round, answers, need: clip(need.trim(), 500), shareNeed: shareNeed && !!need.trim(), updatedAt: now };
      return { ...s, alignment: existing ? s.alignment.map((r) => (r.id === existing.id ? next : r)) : [...s.alignment, next] };
    });
    savingNow.current = false;
    if (!mounted.current) return;
    setSaving(false);
    if (refused) {
      setSaveErr(friendlyError(refused));
      return;
    }
    router.replace('/tools/alignment');
  };

  return (
    <Screen>
      <Stack.Screen options={{ title: t('check.title') }} />
      {step === 0 ? <Intro icon="lock-closed" color={colors.plum}>{t('check.intro')}</Intro> : null}
      {step === 0 && takers === 2 ? <Small>{t('check.privacyTwo')}</Small> : null}
      <View style={{ gap: 6 }}>
        <Small>{t('check.progress', { n: step + 1, total })}</Small>
        <Progress value={(step + 1) / total} color={colors.plum} height={6} />
      </View>

      {q ? (
        <Card style={{ gap: space(3) }}>
          <H2 style={{ fontSize: 18, lineHeight: 25 }}>{t(`check.q.${q.key}.text`, { name: lovedName })}</H2>
          <View style={{ gap: 8 }} accessibilityRole="radiogroup">
            {OPTIONS.map((v) => {
              const on = answers[q.key] === v;
              return (
                <ChoicePressable
                  key={v}
                  accessibilityRole="radio"
                  aria-checked={on}
                  onPress={() => choose(v)}
                  style={[styles.option, on && { borderColor: colors.plum, backgroundColor: `${colors.plum}14` }]}
                >
                  <View style={[styles.dot, on && { backgroundColor: colors.plum, borderColor: colors.plum }]} />
                  <Text style={[styles.optionText, on && { color: colors.plumDeep, fontWeight: '800' }]}>{t(`check.q.${q.key}.${v}`)}</Text>
                </ChoicePressable>
              );
            })}
          </View>
        </Card>
      ) : (
        <Card style={{ gap: space(3) }}>
          <H2>{t('check.needTitle')}</H2>
          <Field label={t('check.needLabel')} placeholder={t('check.needPlaceholder')} value={need} onChangeText={setNeed} multiline maxLength={500} />
          <Row style={{ justifyContent: 'space-between' }}>
            <Body style={{ flex: 1 }}>{t('check.shareNeed')}</Body>
            <Switch accessibilityLabel={t('check.shareNeed')} value={shareNeed} onValueChange={setShareNeed} disabled={!need.trim()} />
          </Row>
        </Card>
      )}

      {saveErr && !q ? <Small style={{ color: colors.coralDeep }}>{saveErr}</Small> : null}
      <Row style={{ justifyContent: 'space-between' }}>
        <Button small kind="ghost" icon="chevron-back" title={t('check.back')} disabled={step === 0} onPress={() => setStep((s) => Math.max(0, s - 1))} />
        {q ? (
          <Button small kind="secondary" title={t('check.next')} disabled={!answers[q.key]} onPress={() => setStep((s) => s + 1)} />
        ) : (
          <Button icon="checkmark" title={saving ? t('common:actions.oneMoment') : t('check.save')} disabled={saving || questions.some((x) => !answers[x.key])} onPress={save} />
        )}
      </Row>
    </Screen>
  );
}

const styles = StyleSheet.create({
  option: { flexDirection: 'row', alignItems: 'center', gap: space(3), borderWidth: 1, borderColor: colors.line, borderRadius: radius.md, padding: space(3.5), backgroundColor: colors.card },
  dot: { width: 18, height: 18, borderRadius: 9, borderWidth: 2, borderColor: colors.line },
  optionText: { flex: 1, fontSize: 16, color: colors.ink },
});
