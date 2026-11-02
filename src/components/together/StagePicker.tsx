import { Ionicons } from '@expo/vector-icons';
import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Text, View } from 'react-native';
import { useTogether } from '@/components/together/useTogether';
import { Button, Small } from '@/components/ui';
import { pickStage, savedStartDay } from '@/lib/recoveryDays';
import { canManageFamily } from '@/lib/scores';
import { useFamily } from '@/store/FamilyStore';
import { colors, radius, space } from '@/theme';
import { FAMILY_STAGES, type FamilyStage } from '@/types';
import { ChoicePressable } from '@/components/ChoicePressable';

const ICON: Record<FamilyStage, 'alert-circle' | 'medkit' | 'sunny'> = { active: 'alert-circle', treatment: 'medkit', recovery: 'sunny' };

/** Where the family is right now (still using / in treatment / early recovery). Family helpers set it. */
/** With no one added yet the name is "your loved one", at the start of the sentence. */
const sentence = (s: string) => s.charAt(0).toUpperCase() + s.slice(1);

export function StagePicker({ onPicked }: { onPicked?: () => void }) {
  const { t } = useTranslation('together');
  const { state, me, mode, update } = useFamily();
  const { lovedName, helper: isHelper } = useTogether();
  // Family helpers, and in a recovery-only family its approver (matches guard_family_update).
  const helper = me.role === 'recovery' ? canManageFamily(me, state.members, mode === 'demo') : isHelper;
  // Back to still using clears the saved start day, which the whole family (and their professionals) sees. A mis-tap
  // and a tap back would restart the count today, so that one asks first.
  const [asking, setAsking] = useState(false);
  const apply = (stage: FamilyStage) => {
    // Back to still using clears the saved start day; moving on with none saved starts the count today.
    if (helper && stage !== state.stage) update((s) => pickStage(s, stage));
    setAsking(false);
    onPicked?.();
  };
  const pick = (stage: FamilyStage) => {
    if (helper && stage === 'active' && stage !== state.stage && savedStartDay(state) !== null) {
      setAsking(true);
      return;
    }
    apply(stage);
  };
  return (
    <View style={{ gap: 8 }}>
    <View style={{ gap: 8 }} accessibilityRole="radiogroup">
      {FAMILY_STAGES.map((k) => {
        const on = state.stage === k;
        return (
          <ChoicePressable
            key={k}
            accessibilityRole="radio"
            aria-checked={on} aria-disabled={!helper}
            disabled={!helper}
            onPress={() => pick(k)}
            style={{ flexDirection: 'row', gap: space(3), alignItems: 'center', padding: space(3.5), borderRadius: radius.md, borderWidth: 1, borderColor: on ? colors.plum : colors.line, backgroundColor: on ? colors.plumSoft : colors.card }}
          >
            <Ionicons name={ICON[k]} size={22} color={on ? colors.plum : colors.muted} />
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={{ fontWeight: '800', fontSize: 15, color: on ? colors.plumDeep : colors.ink }}>{t(`stage.${k}.name`)}</Text>
              <Small>{sentence(t(`stage.${k}.desc`, { name: lovedName }))}</Small>
            </View>
            {on ? <Ionicons name="checkmark-circle" size={20} color={colors.plum} /> : null}
          </ChoicePressable>
        );
      })}
    </View>
    {asking ? (
      <View style={{ gap: space(1.5) }}>
        <Small style={{ color: colors.ink }}>{t('stage.activeConfirm')}</Small>
        <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
          <Button small kind="danger" title={t('stage.activeConfirmButton')} onPress={() => apply('active')} />
          <Button small kind="ghost" title={t('common:actions.cancel')} onPress={() => setAsking(false)} />
        </View>
      </View>
    ) : null}
    </View>
  );
}
