import { Ionicons } from '@expo/vector-icons';
import { useTranslation } from 'react-i18next';
import { Pressable, Text, View } from 'react-native';
import { useTogether } from '@/components/together/useTogether';
import { Small } from '@/components/ui';
import { pickStage } from '@/lib/recoveryDays';
import { useFamily } from '@/store/FamilyStore';
import { colors, radius, space } from '@/theme';
import { FAMILY_STAGES, type FamilyStage } from '@/types';

const ICON: Record<FamilyStage, 'alert-circle' | 'medkit' | 'sunny'> = { active: 'alert-circle', treatment: 'medkit', recovery: 'sunny' };

/** Where the family is right now (still using / in treatment / early recovery). Family helpers set it. */
export function StagePicker({ onPicked }: { onPicked?: () => void }) {
  const { t } = useTranslation('together');
  const { state, update } = useFamily();
  const { lovedName, helper } = useTogether();
  const pick = (stage: FamilyStage) => {
    // Back to still using clears the saved start day; moving on with none saved starts the count today.
    if (helper && stage !== state.stage) update((s) => pickStage(s, stage));
    onPicked?.();
  };
  return (
    <View style={{ gap: 8 }} accessibilityRole="radiogroup">
      {FAMILY_STAGES.map((k) => {
        const on = state.stage === k;
        return (
          <Pressable
            key={k}
            accessibilityRole="radio"
            accessibilityState={{ selected: on, disabled: !helper }}
            disabled={!helper}
            onPress={() => pick(k)}
            style={{ flexDirection: 'row', gap: space(3), alignItems: 'center', padding: space(3.5), borderRadius: radius.md, borderWidth: 1, borderColor: on ? colors.plum : colors.line, backgroundColor: on ? colors.plumSoft : colors.card }}
          >
            <Ionicons name={ICON[k]} size={22} color={on ? colors.plum : colors.muted} />
            <View style={{ flex: 1, gap: 2 }}>
              <Text style={{ fontWeight: '800', fontSize: 15, color: on ? colors.plum : colors.ink }}>{t(`stage.${k}.name`)}</Text>
              <Small>{t(`stage.${k}.desc`, { name: lovedName })}</Small>
            </View>
            {on ? <Ionicons name="checkmark-circle" size={20} color={colors.plum} /> : null}
          </Pressable>
        );
      })}
    </View>
  );
}
