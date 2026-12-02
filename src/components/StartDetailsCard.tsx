import { Ionicons } from '@expo/vector-icons';
import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Text, View } from 'react-native';
import { ChoicePressable } from '@/components/ChoicePressable';
import { Button, Card, Chips, Field, Label, Row, Small } from '@/components/ui';
import { addDays, dayKey } from '@/lib/dates';
import { friendlyError } from '@/lib/errors';
import { MAX_DAYS, parseDays } from '@/lib/onboardingForm';
import { markFreshFamily, markStartDetailsDone, readFreshFamily, startDetailsDone } from '@/lib/pendingConnect';
import { pickStage } from '@/lib/recoveryDays';
import { useFamily } from '@/store/FamilyStore';
import { colors, radius, space } from '@/theme';
import { FAMILY_FOCUSES, FAMILY_STAGES, type FamilyFocus, type FamilyStage, type FamilyState } from '@/types';

const STAGE_ICON: Record<FamilyStage, 'alert-circle' | 'medkit' | 'sunny'> = { active: 'alert-circle', treatment: 'medkit', recovery: 'sunny' };

/**
 * The family as this card saves it: the stage (as Family Members' picker does: leaving "still using" with no day saved
 * starts the count today), the days so far when they gave them, and what's hardest when they picked it.
 */
export function withStartDetails(s: FamilyState, stage: FamilyStage, startDay: string | undefined, focus: FamilyFocus | null): FamilyState {
  // Where the family started (not a move into treatment on Our progress), however long after sign-up it is answered.
  // Still using (no change): nothing to mark.
  let next: FamilyState = stage === s.stage ? pickStage(s, stage) : { ...pickStage(s, stage), stageStartMark: stage };
  if (stage !== 'active' && startDay) next = { ...next, recoveryStartDay: startDay, recoveryStartSaved: startDay };
  if (focus) next = { ...next, focus };
  return next;
}

/**
 * Whether Today asks where things are: only of the family helper who just started this family on this phone (the same
 * mark the first step uses), until they answer or put it off, and while nobody has set the stage or focus elsewhere.
 */
export function useStartDetails(helper: boolean) {
  const { state, mode } = useFamily();
  const familyId = state.familyId;
  const [open, setOpen] = useState<boolean | null>(null);
  useFocusEffect(
    useCallback(() => {
      let live = true;
      void Promise.all([readFreshFamily(familyId), startDetailsDone(familyId)]).then(([fresh, done]) => {
        if (live) setOpen(fresh !== null && !done);
      });
      return () => {
        live = false;
      };
    }, [familyId]),
  );
  const pending = mode === 'synced' && helper && open === true && state.stage === 'active' && !state.focus;
  const finish = () => {
    setOpen(false);
    void markStartDetailsDone(familyId);
  };
  return { pending, finish };
}

/**
 * Setup asks only what making the family needs; this asks the rest the first time it matters, on Today: where things
 * are (it puts the right tools first and picks the first step), the days so far, and what's hardest. All optional.
 */
export function StartDetailsCard({ onDone }: { onDone: () => void }) {
  const { t } = useTranslation('auth');
  const { state, save } = useFamily();
  const [stage, setStage] = useState<FamilyStage | null>(null);
  const [days, setDays] = useState('');
  const [focus, setFocus] = useState<FamilyFocus | null>(null);
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const familyId = state.familyId;

  const submit = async () => {
    if (!stage || busy) return;
    // Days only mean something once the loved one has stopped (in treatment or recovery).
    const n = stage !== 'active' ? parseDays(days) : undefined;
    if (n === null) return setErr(t('onboarding.daysInvalid', { max: MAX_DAYS }));
    setBusy(true);
    setErr(null);
    const startDay = typeof n === 'number' ? dayKey(addDays(new Date(), -n)) : undefined;
    const refused = await save((s) => withStartDetails(s, stage, startDay, focus));
    setBusy(false);
    if (refused) return setErr(friendlyError(refused));
    // Kept on the phone too, as setup kept it: the first step still knows what's hardest on a server without the column.
    // None picked here: what the person said at sign-up ("What's happening?") stays.
    if (familyId && focus) void markFreshFamily(familyId, focus);
    onDone();
  };

  return (
    <Card tint={colors.bridgeSoft} style={{ gap: space(3), borderColor: `${colors.bridge}55` }}>
      <View style={{ gap: 2 }}>
        <Label>{t('startDetails.label')}</Label>
        <Small style={{ color: colors.ink }}>{t('startDetails.why')}</Small>
      </View>
      <Text style={{ fontWeight: '800', fontSize: 15, color: colors.ink }}>{t('onboarding.stage.question')}</Text>
      <View style={{ gap: 8 }} accessibilityRole="radiogroup">
        {FAMILY_STAGES.map((k) => (
          <ChoicePressable
            key={k}
            accessibilityRole="radio"
            aria-checked={stage === k}
            onPress={() => setStage(k)}
            style={{ flexDirection: 'row', alignItems: 'center', gap: space(3), padding: space(3), borderRadius: radius.md, borderWidth: stage === k ? 2 : 1, borderColor: stage === k ? colors.bridge : colors.line, backgroundColor: colors.card }}
          >
            <Ionicons name={STAGE_ICON[k]} size={20} color={stage === k ? colors.bridge : colors.muted} />
            <View style={{ flex: 1 }}>
              <Text style={{ fontSize: 15, fontWeight: '800', color: colors.ink }}>{t(`onboarding.stage.${k}`)}</Text>
              <Small>{t(`onboarding.stage.${k}Sub`)}</Small>
            </View>
            {stage === k ? <Ionicons name="checkmark-circle" size={20} color={colors.bridge} /> : null}
          </ChoicePressable>
        ))}
      </View>
      {stage && stage !== 'active' ? (
        <Field label={t(stage === 'treatment' ? 'onboarding.daysTreatment' : 'onboarding.days')} value={days} onChangeText={setDays} keyboardType="number-pad" maxLength={5} placeholder={t('onboarding.daysPlaceholder')} />
      ) : null}
      <Label>{t('onboarding.focus.question')}</Label>
      <Chips options={FAMILY_FOCUSES} value={focus} onChange={setFocus} labels={Object.fromEntries(FAMILY_FOCUSES.map((k) => [k, t(`onboarding.focus.${k}`)])) as Record<FamilyFocus, string>} />
      {err ? <Small style={{ color: colors.coralDeep }}>{err}</Small> : null}
      <Row style={{ gap: space(2), flexWrap: 'wrap' }}>
        <Button small icon="checkmark" title={busy ? t('common:actions.oneMoment') : t('startDetails.save')} onPress={() => void submit()} disabled={busy || !stage} />
        <Button small kind="ghost" title={t('startDetails.later')} onPress={onDone} disabled={busy} />
      </Row>
      {!stage ? <Small>{t('startDetails.pickFirst')}</Small> : null}
    </Card>
  );
}
