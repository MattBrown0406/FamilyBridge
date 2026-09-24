import { View } from 'react-native';
import { ToolTile } from '@/components/ToolTile';
import { Screen, Section } from '@/components/ui';
import { TOOLS, type ToolDef } from '@/data/tools';

const GROUPS: ToolDef['group'][] = ['Accountability', 'Getting on the same page', 'Wellbeing & connection', 'Safety & support'];

export default function Tools() {
  return (
    <Screen>
      {GROUPS.map((g) => (
        <Section key={g} title={g}>
          <View style={{ gap: 10 }}>
            {TOOLS.filter((t) => t.group === g).map((t) => (
              <ToolTile key={t.key} tool={t} />
            ))}
          </View>
        </Section>
      ))}
    </Screen>
  );
}
