import { Ionicons } from '@expo/vector-icons';
import { Stack } from 'expo-router';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { Body, Button, Card, Field, H2, IconButton, Intro, Row, Screen, Section, Small } from '@/components/ui';
import { relTime } from '@/lib/dates';
import { friendlyError } from '@/lib/errors';
import { useFamily } from '@/store/FamilyStore';
import { colors, space } from '@/theme';
import type { RelapsePlan } from '@/types';

export default function RelapsePlanScreen() {
  const { t } = useTranslation('relapse');
  const { state, update, save } = useFamily();
  const plan = state.relapsePlan;
  const [sign, setSign] = useState('');
  const [who, setWho] = useState('');
  const [action, setAction] = useState('');
  const [wont, setWont] = useState('');

  const set = (fn: (p: RelapsePlan) => RelapsePlan) => update((s) => ({ ...s, relapsePlan: { ...fn(s.relapsePlan), updatedAt: new Date().toISOString() } }));
  // Adding a line waits for the store: a refused one stays in its box, with the reason.
  const [adding, setAdding] = useState(false);
  const [addErr, setAddErr] = useState<{ on: 'sign' | 'step' | 'wont'; text: string } | null>(null);
  const add = async (on: 'sign' | 'step' | 'wont', fn: (p: RelapsePlan) => RelapsePlan, clear: () => void) => {
    if (adding) return;
    setAdding(true);
    setAddErr(null);
    const refused = await save((s) => ({ ...s, relapsePlan: { ...fn(s.relapsePlan), updatedAt: new Date().toISOString() } }));
    setAdding(false);
    if (refused) return setAddErr({ on, text: friendlyError(refused) });
    clear();
  };

  return (
    <Screen>
      <Stack.Screen options={{ title: t('title') }} />
      <Intro icon="git-branch" color={colors.coral}>
        {t('intro')}
      </Intro>
      {plan.updatedAt ? <Small>{t('lastUpdated', { time: relTime(plan.updatedAt) })}</Small> : null}

      <Section title={t('warningSigns')}>
        <Card style={{ gap: 10 }}>
          {plan.warningSigns.map((w, i) => (
            <Row key={i} style={{ justifyContent: 'space-between' }}>
              <Row style={{ flex: 1 }}>
                <Ionicons name="eye" size={16} color={colors.sunrise} />
                <Body style={{ flex: 1 }}>{w}</Body>
              </Row>
              <IconButton icon="close" color={colors.muted} label={t('common:actions.remove')} onPress={() => set((p) => ({ ...p, warningSigns: p.warningSigns.filter((_, j) => j !== i) }))} />
            </Row>
          ))}
          <Row>
            <View style={{ flex: 1 }}>
              <Field value={sign} onChangeText={setSign} placeholder={t('addSignPlaceholder')} />
            </View>
            <Button small title={t('common:actions.add')} disabled={adding} onPress={() => { const v = sign; if (v.trim()) void add('sign', (p) => ({ ...p, warningSigns: [...p.warningSigns, v.trim()] }), () => setSign((x) => (x === v ? '' : x))); }} />
          </Row>
          {addErr?.on === 'sign' ? <Small style={{ color: colors.coralDeep }}>{addErr.text}</Small> : null}
        </Card>
      </Section>

      <Section title={t('whoDoesWhat')}>
        {plan.steps.map((st, i) => (
          <Card key={i} style={{ flexDirection: 'row', gap: space(3), alignItems: 'flex-start' }}>
            <View style={{ width: 28, height: 28, borderRadius: 14, backgroundColor: colors.coralDeep, alignItems: 'center', justifyContent: 'center' }}>
              <H2 style={{ color: '#fff', fontSize: 14 }}>{i + 1}</H2>
            </View>
            <View style={{ flex: 1 }}>
              <H2 style={{ fontSize: 15 }}>{st.who}</H2>
              <Body>{st.action}</Body>
            </View>
            <IconButton icon="close" color={colors.muted} label={t('removeStep')} onPress={() => set((p) => ({ ...p, steps: p.steps.filter((_, j) => j !== i) }))} />
          </Card>
        ))}
        <Card style={{ gap: 8 }}>
          <Field value={who} onChangeText={setWho} placeholder={t('whoPlaceholder')} />
          <Field value={action} onChangeText={setAction} placeholder={t('actionPlaceholder')} />
          {addErr?.on === 'step' ? <Small style={{ color: colors.coralDeep }}>{addErr.text}</Small> : null}
          <Button small title={t('addStep')} disabled={adding} onPress={() => { const w = who, a = action; if (w.trim() && a.trim()) void add('step', (p) => ({ ...p, steps: [...p.steps, { who: w.trim(), action: a.trim() }] }), () => { setWho((x) => (x === w ? '' : x)); setAction((x) => (x === a ? '' : x)); }); }} />
        </Card>
      </Section>

      <Section title={t('notDo')}>
        <Card style={{ gap: 10 }}>
          {plan.whatWeWillNotDo.map((w, i) => (
            <Row key={i} style={{ justifyContent: 'space-between' }}>
              <Row style={{ flex: 1 }}>
                <Ionicons name="close-circle" size={16} color={colors.coral} />
                <Body style={{ flex: 1 }}>{w}</Body>
              </Row>
              <IconButton icon="close" color={colors.muted} label={t('common:actions.remove')} onPress={() => set((p) => ({ ...p, whatWeWillNotDo: p.whatWeWillNotDo.filter((_, j) => j !== i) }))} />
            </Row>
          ))}
          <Row>
            <View style={{ flex: 1 }}>
              <Field value={wont} onChangeText={setWont} placeholder={t('notDoPlaceholder')} />
            </View>
            <Button small title={t('common:actions.add')} disabled={adding} onPress={() => { const v = wont; if (v.trim()) void add('wont', (p) => ({ ...p, whatWeWillNotDo: [...p.whatWeWillNotDo, v.trim()] }), () => setWont((x) => (x === v ? '' : x))); }} />
          </Row>
          {addErr?.on === 'wont' ? <Small style={{ color: colors.coralDeep }}>{addErr.text}</Small> : null}
        </Card>
      </Section>
    </Screen>
  );
}
