import { Ionicons } from '@expo/vector-icons';
import { Stack } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Switch, View } from 'react-native';
import { addOwn, cleanDraft, draftFrom, draftProblems, editOwn, isFull, isIntakeOwner, removeQuestion, sameDraft, toggleLibrary, type IntakeDraft } from '@/components/intake/intakeRules';
import { ProNotLoaded } from '@/components/pro/ProNotLoaded';
import { Body, Button, Card, Field, Intro, Pill, Row, Screen, Section, Small } from '@/components/ui';
import { useUnsavedGuard } from '@/components/unsavedChanges';
import { useBusy } from '@/components/useBusy';
import { uid } from '@/lib/id';
import { INTAKE_LIBRARY, INTAKE_MAX, intakeTemplate, saveIntakeTemplate, type IntakeTemplate } from '@/lib/intake';
import { limitTyped } from '@/lib/limits';
import { useFamily } from '@/store/FamilyStore';
import { usePro } from '@/store/ProStore';
import { colors, space } from '@/theme';

const errText = (e: unknown) => (e instanceof Error ? e.message : String(e));
const count = (s: string) => Array.from(s).length;

/** The practice owner's intake: template questions, its own, the service agreement and the cancellation policy. */
export default function IntakeEditor() {
  const { t } = useTranslation('intake');
  const { mode } = useFamily();
  const { pro } = usePro();
  const live = mode === 'pro';
  const orgId = pro?.org.id;
  const owner = isIntakeOwner(pro);
  // The intake as last read for this practice, and the owner's edits to it.
  const [read, setRead] = useState<{ orgId: string; template: IntakeTemplate | null } | null>(null);
  const [readErr, setReadErr] = useState<string | null>(null);
  const [draft, setDraft] = useState<IntakeDraft>(() => draftFrom(null));
  const [showProblems, setShowProblems] = useState(false);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const { busy, guard } = useBusy();
  const seq = useRef(0);

  const load = useCallback(async () => {
    if (!live || !orgId || !owner) return;
    const mine = ++seq.current;
    setReadErr(null);
    try {
      const template = await intakeTemplate(orgId);
      if (mine !== seq.current) return;
      setRead({ orgId, template });
      setDraft(draftFrom(template));
    } catch (e) {
      if (mine === seq.current) setReadErr(errText(e));
    }
  }, [live, orgId, owner]);
  // Read once (not on every focus: a re-read would replace what's being typed).
  useEffect(() => {
    void load();
    return () => {
      seq.current++;
    };
  }, [load]);

  const current = read && read.orgId === orgId ? read : null;
  const dirty = !!current && !sameDraft(draft, draftFrom(current.template));
  useUnsavedGuard(dirty && !busy);

  const save = () =>
    guard(async () => {
      if (draftProblems(draft).length) return setShowProblems(true);
      setMsg(null);
      try {
        const x = cleanDraft(draft);
        const version = await saveIntakeTemplate(x.questions, x.agreement, x.policy);
        setShowProblems(false);
        await load();
        setMsg({ ok: true, text: t('editor.saved', { version }) });
      } catch (e) {
        setMsg({ ok: false, text: errText(e) });
      }
    });

  if (!pro) return <ProNotLoaded title={t('editor.title')} />;
  const title = <Stack.Screen options={{ title: t('editor.title') }} />;
  if (!live || !owner) {
    return (
      <Screen>
        {title}
        <Intro icon="clipboard" color={colors.bridge}>
          {t('editor.intro')}
        </Intro>
        <Card tint={colors.sunriseSoft}>
          <Small style={{ color: colors.ink }}>{live ? t('editor.notOwner') : t('editor.demo')}</Small>
        </Card>
      </Screen>
    );
  }

  const full = isFull(draft);
  const own = draft.questions.filter((q) => !q.key);
  const problems = showProblems ? draftProblems(draft) : [];
  return (
    <Screen>
      {title}
      <Intro icon="clipboard" color={colors.bridge}>
        {t('editor.intro')}
      </Intro>

      {readErr ? (
        <Card tint={colors.coralSoft} style={{ gap: space(2) }}>
          <Small style={{ color: colors.ink }}>{readErr}</Small>
          <Button small kind="secondary" title={t('common:actions.tryAgain')} onPress={() => void load()} />
        </Card>
      ) : null}
      {!current && !readErr ? <Small>{t('loading')}</Small> : null}

      {current ? (
        <>
          <Card tint={colors.plumSoft} style={{ flexDirection: 'row', gap: space(2), alignItems: 'flex-start' }}>
            <Ionicons name="information-circle" size={16} color={colors.plum} style={{ marginTop: 2 }} />
            <View style={{ flex: 1, gap: 4 }}>
              {current.template ? <Pill text={t('editor.version', { version: current.template.version })} color={colors.bridge} /> : null}
              <Small style={{ color: colors.ink }}>{t('editor.versionNote')}</Small>
            </View>
          </Card>

          <Section title={t('editor.libraryTitle')}>
            <Small>{t('editor.libraryHint')}</Small>
            {INTAKE_LIBRARY.map((k) => {
              const on = draft.questions.some((q) => q.key === k);
              const label = t(`library.${k}`);
              return (
                <Row key={k} style={{ alignItems: 'center' }}>
                  <Body style={{ flex: 1 }}>{label}</Body>
                  <Switch accessibilityLabel={label} value={on} disabled={!on && full} onValueChange={() => setDraft((d) => toggleLibrary(d, k))} />
                </Row>
              );
            })}
          </Section>

          <Section title={t('editor.ownTitle')}>
            <Small>{t('editor.ownHint', { max: INTAKE_MAX.questionText })}</Small>
            {own.map((q, i) => (
              <Card key={q.id} style={{ gap: space(2) }}>
                <Field
                  label={t('editor.ownLabel', { n: i + 1 })}
                  value={q.text ?? ''}
                  onChangeText={(v) => setDraft((d) => editOwn(d, q.id, limitTyped(q.text ?? '', v, INTAKE_MAX.questionText)))}
                  placeholder={t('editor.ownPlaceholder')}
                  multiline
                />
                <Button small kind="ghost" icon="trash-outline" title={t('editor.remove')} onPress={() => setDraft((d) => removeQuestion(d, q.id))} />
              </Card>
            ))}
            <Button small kind="secondary" icon="add" title={t('editor.add')} disabled={full} onPress={() => setDraft((d) => addOwn(d, uid()))} />
            <Small>{full ? t('editor.full', { max: INTAKE_MAX.questions }) : t('editor.count', { count: draft.questions.length, max: INTAKE_MAX.questions })}</Small>
          </Section>

          <Section title={t('editor.agreementTitle')}>
            <Small>{t('editor.agreementHint')}</Small>
            <Field
              accessibilityLabel={t('editor.agreementTitle')}
              value={draft.agreement}
              onChangeText={(v) => setDraft((d) => ({ ...d, agreement: limitTyped(d.agreement, v, INTAKE_MAX.agreement) }))}
              placeholder={t('editor.agreementPlaceholder')}
              multiline
              style={{ minHeight: 160 }}
            />
            <Small>{t('editor.chars', { count: count(draft.agreement), max: INTAKE_MAX.agreement })}</Small>
          </Section>

          <Section title={t('editor.policyTitle')}>
            <Small>{t('editor.policyHint')}</Small>
            <Field
              accessibilityLabel={t('editor.policyTitle')}
              value={draft.policy}
              onChangeText={(v) => setDraft((d) => ({ ...d, policy: limitTyped(d.policy, v, INTAKE_MAX.policy) }))}
              placeholder={t('editor.policyPlaceholder')}
              multiline
            />
            <Small>{t('editor.chars', { count: count(draft.policy), max: INTAKE_MAX.policy })}</Small>
          </Section>

          <View style={{ gap: space(2), marginTop: space(6) }}>
            {problems.map((p) => (
              <Small key={p} style={{ color: colors.coralDeep }}>
                {t(`editor.problems.${p}`, { max: INTAKE_MAX.questions })}
              </Small>
            ))}
            <Button icon="checkmark" title={busy ? t('common:actions.oneMoment') : t('editor.save')} disabled={busy || !dirty} onPress={save} />
            {msg ? <Small style={{ color: msg.ok ? colors.sageDeep : colors.coralDeep }}>{msg.text}</Small> : null}
          </View>
        </>
      ) : null}
    </Screen>
  );
}
