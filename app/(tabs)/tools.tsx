import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { ToolTile } from '@/components/ToolTile';
import { Button, Screen, Section, Small } from '@/components/ui';
import { TOOL_GROUPS, toolsFor } from '@/data/tools';
import { useFamily } from '@/store/FamilyStore';

export default function Tools() {
  const { t } = useTranslation('tools');
  const { t: tg } = useTranslation('together');
  const { me, state } = useFamily();
  const [showAll, setShowAll] = useState(false);
  const { shown, hidden } = toolsFor(me.role, state.stage, showAll);
  return (
    <Screen>
      {hidden || showAll ? <Small>{showAll ? t('filter.all') : t(me.role === 'recovery' ? 'filter.forStageRecovery' : 'filter.forStage', { stage: tg(`stage.${state.stage}.name`) })}</Small> : null}
      {TOOL_GROUPS.map((g) => {
        const list = shown.filter((x) => x.group === g);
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
      {showAll ? <Button kind="ghost" icon="funnel" title={t('filter.showStage')} onPress={() => setShowAll(false)} /> : null}
    </Screen>
  );
}
