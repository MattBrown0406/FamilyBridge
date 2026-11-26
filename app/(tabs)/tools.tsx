import AsyncStorage from '@react-native-async-storage/async-storage';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { ToolTile } from '@/components/ToolTile';
import { Button, Screen, Section, Small } from '@/components/ui';
import { chosenStage, TOOL_GROUPS, toolsView } from '@/data/tools';
import { useFamily } from '@/store/FamilyStore';

const SHOW_ALL_KEY = 'fb.tools.showAll';

export default function Tools() {
  const { t } = useTranslation('tools');
  const { t: tg } = useTranslation('together');
  const { me, state } = useFamily();
  const [showAll, setShowAllState] = useState(false);
  // "Show all tools" sticks on this device (a family whose stage was never set may want every tool).
  useEffect(() => {
    void AsyncStorage.getItem(SHOW_ALL_KEY).then((v) => { if (v === '1') setShowAllState(true); }).catch(() => {});
  }, []);
  const setShowAll = (on: boolean) => {
    setShowAllState(on);
    void (on ? AsyncStorage.setItem(SHOW_ALL_KEY, '1') : AsyncStorage.removeItem(SHOW_ALL_KEY)).catch(() => {});
  };
  // Every family created before stage-first onboarding has the default stage "still using", whatever their real
  // stage is. Filter and order only by a stage the family chose: a stage other than the default, or one saved with
  // what's hardest. `filters`: whether the stage filter hides anything for this person (never for the person in
  // recovery). `first`: a family helper's "Start with these" (only the order changes; every tool stays listed).
  const stage = chosenStage(state);
  const { first, rest, hidden, filters } = toolsView(me.role, stage, showAll);
  return (
    <Screen>
      {filters ? <Small>{showAll ? t('filter.all') : t('filter.forStage', { stage: tg(`stage.${state.stage}.name`) })}</Small> : null}
      {first.length ? (
        <Section title={t('first.title')}>
          {/* Only family helpers get this section, and they can change the stage in Family Members. */}
          {filters ? null : <Small>{t('first.sub', { stage: tg(`stage.${state.stage}.name`) })}</Small>}
          <View style={{ gap: 10 }}>
            {first.map((x) => (
              <ToolTile key={x.key} tool={x} />
            ))}
          </View>
        </Section>
      ) : null}
      {TOOL_GROUPS.map((g) => {
        const list = rest.filter((x) => x.group === g);
        if (!list.length) return null;
        return (
          <Section key={g} title={t(`groups.${g}`)}>
            <View style={{ gap: 10 }}>
              {list.map((x) => (
                <ToolTile key={x.key} tool={x} />
              ))}
            </View>
          </Section>
        );
      })}
      {hidden ? <Button kind="secondary" icon="apps" title={t('filter.showAll', { count: hidden })} onPress={() => setShowAll(true)} /> : null}
      {showAll && filters ? <Button kind="ghost" icon="funnel" title={t('filter.showStage')} onPress={() => setShowAll(false)} /> : null}
    </Screen>
  );
}
