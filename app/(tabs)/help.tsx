import { useEasyView } from '@/components/EasyView';
import { ToolTile } from '@/components/ToolTile';
import { Section } from '@/components/ui';
import { TOOLS } from '@/data/tools';
import { helpLinks } from '@/lib/hubs';
import { useFamily } from '@/store/FamilyStore';
import { useTranslation } from 'react-i18next';
import Crisis from '../tools/crisis';

/**
 * The Help tab: Crisis & Safety, one tap away (in Easy view and, since 7.0, in the full app). In the full app, What's
 * Happening Right Now? (family helpers) and Overdose Ready sit right under the call buttons. /tools/crisis stays where
 * it always was (the header's SOS, links, every state of the app).
 */
export default function HelpTab() {
  const { t } = useTranslation('hubs');
  const { on: easy } = useEasyView();
  const { me } = useFamily();
  const links = easy ? [] : helpLinks(me.role);
  const quick = links.length ? (
    <Section title={t('help.quick')}>
      {links.map((k) => (
        <ToolTile key={k} tool={TOOLS.find((x) => x.key === k)!} />
      ))}
    </Section>
  ) : undefined;
  return <Crisis inTab quick={quick} />;
}
