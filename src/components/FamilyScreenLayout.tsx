import { Fragment, type ReactElement } from 'react';
import { ActivityIndicator, View } from 'react-native';
import { useFamily } from '@/store/FamilyStore';
import { colors } from '@/theme';

/**
 * Route groups whose screens show (and copy into their own state) the family's data: the tabs, every tool, and What's
 * going on.
 * The store starts from demo data and the navigator mounts under the splash while it loads, so without this a web
 * refresh or a cold-start deep link would mount a form pre-filled from the demo family and save it into the real one.
 */
const FAMILY_ROUTES = (name: string) => name === '(tabs)' || name.startsWith('tools/') || name === 'whats-going-on';

function FamilyReady({ children }: { children: ReactElement }) {
  const { mode, state } = useFamily();
  // The splash covers this while the family loads; nothing under it mounts on data that isn't theirs.
  if (mode === 'loading') {
    return (
      <View style={{ flex: 1, backgroundColor: colors.bg, alignItems: 'center', justifyContent: 'center' }}>
        <ActivityIndicator color={colors.bridge} />
      </View>
    );
  }
  // A different family (demo → account, another account) starts every screen's own state over.
  return <Fragment key={state.familyId ?? 'none'}>{children}</Fragment>;
}

/** The root Stack's screenLayout: holds family screens until the real family is loaded, and remounts them per family. */
export function familyScreenLayout({ route, children }: { route: { name: string }; children: ReactElement }): ReactElement {
  return FAMILY_ROUTES(route.name) ? <FamilyReady>{children}</FamilyReady> : children;
}
