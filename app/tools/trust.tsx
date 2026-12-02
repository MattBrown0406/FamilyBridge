import { Ionicons } from '@expo/vector-icons';
import { Stack } from 'expo-router';
import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { ConfirmButton } from '@/components/ConfirmButton';
import { useTogether } from '@/components/together/useTogether';
import { Avatar, Body, Button, Card, Field, H2, Intro, Pill, Progress, Row, Screen, Section, Sheet, Small, TextCol } from '@/components/ui';
import { fmtWhen } from '@/lib/dates';
import { friendlyError } from '@/lib/errors';
import { clip } from '@/lib/limits';
import { daysInRecovery } from '@/lib/recoveryDays';
import { uid } from '@/lib/id';
import { withNewRow } from '@/lib/newRow';
import { everyoneAgrees, signers, trustProgress } from '@/lib/together';
import { useFamily } from '@/store/FamilyStore';
import { colors, space } from '@/theme';
import type { Agreement, TrustStep } from '@/types';

/** Trust Ladder: what rebuilds trust in early recovery, and what each step earns back — agreed ahead of time. */
export default function TrustLadder() {
  const { t } = useTranslation('together');
  const { state, me, update, save } = useFamily();
  const { lovedName, helper, demo } = useTogether();
  const [open, setOpen] = useState(false);
  const [title, setTitle] = useState('');
  const [requirement, setRequirement] = useState('');
  const [days, setDays] = useState('');
  const [saving, setSaving] = useState(false);
  const [failed, setFailed] = useState<string | null>(null);
  // Holds off a second tap made before the re-render that disables the button.
  const inFlight = useRef(false);
  // One id across tries: a save can land and lose its answer, and trying again must not add a second row.
  const newId = useRef<string | null>(null);
  const people = signers(state, demo);
  // Days count only from a saved start day (none while the loved one is still using).
  const sober = Math.max(0, daysInRecovery(state) ?? 0);
  const order = { working: 0, paused: 1, earned: 2 } as const;
  const steps = [...state.trustSteps].sort((a, b) => order[a.status] - order[b.status] || (a.days ?? 9999) - (b.days ?? 9999));
  const canAnswer = me.role !== 'professional';

  const patch = (id: string, fn: (x: TrustStep) => TrustStep) => update((s) => ({ ...s, trustSteps: s.trustSteps.map((x) => (x.id === id ? fn(x) : x)) }));
  const answer = (x: TrustStep, a: Agreement) => patch(x.id, (y) => ({ ...y, agreements: { ...y.agreements, [me.id]: a } }));
  const add = () => {
    if (!title.trim() || inFlight.current) return;
    const n = Number(days.replace(/\D/g, ''));
    const step: TrustStep = { id: (newId.current ??= uid()), title: clip(title.trim(), 120), requirement: clip(requirement.trim(), 300), days: n > 0 ? Math.min(n, 3650) : undefined, status: 'working', agreements: { [me.id]: 'agree' }, createdBy: me.id, createdAt: new Date().toISOString() };
    inFlight.current = true;
    setSaving(true);
    setFailed(null);
    // The sheet stays until the answer: a refused save keeps what was typed and says why.
    void save((s) => {
      const trustSteps = withNewRow(s.trustSteps, step, { keep: ['status', 'agreements', 'createdBy', 'createdAt'] });
      return trustSteps === s.trustSteps ? s : { ...s, trustSteps };
    }).then((refused) => {
      inFlight.current = false;
      setSaving(false);
      if (refused) return setFailed(friendlyError(refused));
      clearForm();
      setOpen(false);
    });
  };

  const clearForm = () => {
    newId.current = null;
    setTitle('');
    setRequirement('');
    setDays('');
  };
  // Back on the list after a lost answer: it saved, so the form starts fresh and the next entry gets its own id.
  const openSheet = () => {
    if (state.trustSteps.some((x) => x.id === newId.current)) clearForm();
    setOpen(true);
  };

  return (
    <Screen>
      <Stack.Screen options={{ title: t('trust.title') }} />
      <Intro icon="trending-up" color={colors.sage}>{helper ? t('trust.intro') : t('trust.forYou')}</Intro>
      {helper ? <Button icon="add" title={t('trust.add')} onPress={openSheet} /> : null}
      {steps.length === 0 ? <Small>{helper ? t('trust.empty', { name: lovedName }) : t('trust.emptyForYou')}</Small> : null}

      <Section title={t('trust.title')}>
        {steps.map((x) => {
          const progress = trustProgress(x, state);
          const agreed = everyoneAgrees(x, people);
          const mine = x.agreements[me.id];
          const color = x.status === 'earned' ? colors.sage : x.status === 'paused' ? colors.muted : colors.bridge;
          return (
            <Card key={x.id} tint={x.status === 'earned' ? colors.sageSoft : undefined} style={{ gap: space(2.5) }}>
              <Row wrap style={{ alignItems: 'flex-start' }}>
                <Ionicons name={x.status === 'earned' ? 'trophy' : x.status === 'paused' ? 'pause-circle' : 'trail-sign'} size={22} color={color} />
                <TextCol style={{ gap: 2 }}>
                  <H2 style={{ fontSize: 16 }}>{x.title}</H2>
                  {x.requirement ? <Small style={{ color: colors.ink }}>{x.requirement}</Small> : null}
                </TextCol>
                <Pill text={x.status === 'earned' ? t('trust.earned') : x.status === 'paused' ? t('trust.paused') : t('trust.working')} color={color} />
              </Row>
              {x.status === 'earned' && x.earnedAt ? <Small>{t('trust.earnedOn', { when: fmtWhen(x.earnedAt) })}</Small> : null}
              {progress !== null && x.status !== 'earned' ? (
                <View style={{ gap: 4 }}>
                  <Progress value={progress} color={colors.sage} />
                  <Small>{t('trust.daysOf', { done: Math.min(sober, x.days!), count: x.days! })}</Small>
                </View>
              ) : null}
              <Row style={{ flexWrap: 'wrap', gap: 6 }}>
                {people.map((p) => {
                  const a = x.agreements[p.id];
                  return (
                    <Row key={p.id} style={{ gap: 4 }}>
                      <Avatar member={p} size={22} />
                      <Ionicons name={a === 'agree' ? 'checkmark-circle' : a === 'discuss' ? 'chatbubble-ellipses' : 'ellipse-outline'} size={16} color={a === 'agree' ? colors.sage : a === 'discuss' ? colors.sunrise : colors.muted} />
                    </Row>
                  );
                })}
              </Row>
              <Small>{agreed ? t('trust.agreed') : t('trust.notAgreed')}</Small>
              {canAnswer && x.status !== 'earned' ? (
                <Row style={{ flexWrap: 'wrap', gap: 8 }}>
                  <Button small kind={mine === 'agree' ? 'success' : 'secondary'} icon="checkmark" title={t('trust.agree')} onPress={() => answer(x, 'agree')} />
                  <Button small kind={mine === 'discuss' ? 'danger' : 'secondary'} icon="chatbubbles" title={t('trust.discuss')} onPress={() => answer(x, 'discuss')} />
                </Row>
              ) : null}
              {helper ? (
                <Row style={{ flexWrap: 'wrap', gap: 8, borderTopWidth: 1, borderTopColor: colors.line, paddingTop: space(2.5) }}>
                  {x.status !== 'earned' ? <Button small kind="success" icon="trophy" title={t('trust.markEarned')} disabled={!agreed} onPress={() => patch(x.id, (y) => ({ ...y, status: 'earned', earnedAt: new Date().toISOString() }))} /> : null}
                  {x.status === 'working' ? <Button small kind="ghost" icon="pause" title={t('trust.pause')} onPress={() => patch(x.id, (y) => ({ ...y, status: 'paused' }))} /> : null}
                  {x.status === 'paused' ? <Button small kind="ghost" icon="play" title={t('trust.resume')} onPress={() => patch(x.id, (y) => ({ ...y, status: 'working' }))} /> : null}
                  <ConfirmButton title={t('common:actions.delete')} message={t('common:actions.confirmDelete')} icon="trash-outline" onConfirm={() => update((s) => ({ ...s, trustSteps: s.trustSteps.filter((y) => y.id !== x.id) }))} />
                </Row>
              ) : null}
            </Card>
          );
        })}
      </Section>

      <Sheet visible={open} onClose={() => { if (!saving) { setOpen(false); setFailed(null); } }} title={t('trust.add')}>
        <Field label={t('trust.stepTitle')} placeholder={t('trust.stepTitlePlaceholder')} value={title} onChangeText={setTitle} maxLength={120} />
        <Field label={t('trust.requirement')} placeholder={t('trust.requirementPlaceholder')} value={requirement} onChangeText={setRequirement} multiline maxLength={300} />
        <Field label={t('trust.days')} value={days} onChangeText={setDays} keyboardType="number-pad" maxLength={4} />
        {failed ? <Small style={{ color: colors.coralDeep }}>{failed}</Small> : null}
        <Button title={saving ? t('common:actions.oneMoment') : t('common:actions.save')} disabled={saving || !title.trim()} onPress={add} />
      </Sheet>
    </Screen>
  );
}
