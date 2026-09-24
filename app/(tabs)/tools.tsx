import { useTranslation } from 'react-i18next';
import { View } from 'react-native';
import { ToolTile } from '@/components/ToolTile';
import { Screen, Section } from '@/components/ui';
import { TOOL_GROUPS, TOOLS } from '@/data/tools';

export default function Tools() {
  const { t } = useTranslation('tools');
  return (
    <Screen>
      {TOOL_GROUPS.map((g) => (
        <Section key={g} title={t(`groups.${g}`)}>
          <View style={{ gap: 10 }}>
            {TOOLS.filter((x) => x.group === g).map((x) => (
              <ToolTile key={x.key} tool={x} />
            ))}
          </View>
        </Section>
      ))}
    </Screen>
  );
}
