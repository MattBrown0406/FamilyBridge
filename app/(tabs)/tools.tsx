import AsyncStorage from '@react-native-async-storage/async-storage';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { ToolTile } from '@/components/ToolTile';
import { Button, Screen, Section, Small } from '@/components/ui';
import { orderForStage, TOOL_GROUPS, toolsFor } from '@/data/tools';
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
  // stage is. Filter only when the family chose it: a stage other than the default, or the stage-first onboarding.
  const stage = state.stage !== 'active' || state.focus ? state.stage : undefined;
  const { shown, hidden } = toolsFor(me.role, stage, showAll);
  // Whether the stage filter hides anything for this person at all (never for the person in recovery).
  const filters = toolsFor(me.role, stage, false).hidden > 0;
  // The family's stage puts its most useful tools first (only the order changes; every tool stays listed). By the stage
  // saved, also the starting "still using" a family that hasn't answered yet has: most families start there.
  const { first, rest } = orderForStage(shown, state.stage);
  return (
    <Screen>
      {filters ? <Small>{showAll ? t('filter.all') : t('filter.forStage', { stage: tg(`stage.${state.stage}.name`) })}</Small> : null}
      {first.length ? (
        <Section title={t('first.title')}>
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
