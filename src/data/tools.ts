import type { Href } from 'expo-router';
import type { IconName } from '@/components/ui';
import { colors } from '@/theme';

/** Stable group ids; display text lives in the `tools` namespace under `groups.<id>`. */
export type ToolGroup = 'accountability' | 'samePage' | 'wellbeing' | 'safety';
export const TOOL_GROUPS: readonly ToolGroup[] = ['accountability', 'samePage', 'wellbeing', 'safety'];

export type ToolKey = 'finances' | 'meetings' | 'appointments' | 'medications' | 'boundaries' | 'goals' | 'relapse' | 'meeting' | 'checkin' | 'wins' | 'care' | 'crisis' | 'family' | 'professionals' | 'liveCoach' | 'insights' | 'tests' | 'aftercare' | 'letters' | 'rehearse';

/** Title/blurb display text lives in the `tools` namespace under `items.<key>.{title,blurb}`. */
export interface ToolDef {
  key: ToolKey;
  icon: IconName;
  color: string;
  href: Href;
  group: ToolGroup;
  /** Hidden from the person in recovery (family-helper tools). */
  helpersOnly?: boolean;
}

export const TOOLS: ToolDef[] = [
  { key: 'finances', icon: 'wallet', color: colors.sage, href: '/tools/finances', group: 'accountability' },
  { key: 'meetings', icon: 'people', color: colors.bridge, href: '/tools/meetings', group: 'accountability' },
  { key: 'tests', icon: 'flask', color: colors.plum, href: '/tools/drug-tests', group: 'accountability' },
  { key: 'appointments', icon: 'calendar', color: colors.coral, href: '/tools/appointments', group: 'accountability' },
  { key: 'medications', icon: 'medical', color: colors.plum, href: '/tools/medications', group: 'accountability' },
  { key: 'insights', icon: 'sparkles', color: colors.plum, href: '/tools/insights', group: 'samePage', helpersOnly: true },
  { key: 'boundaries', icon: 'shield-checkmark', color: colors.plum, href: '/tools/boundaries', group: 'samePage' },
  { key: 'goals', icon: 'flag', color: colors.sunrise, href: '/tools/goals', group: 'samePage' },
  { key: 'relapse', icon: 'git-branch', color: colors.coral, href: '/tools/relapse-plan', group: 'samePage' },
  { key: 'aftercare', icon: 'document-text', color: colors.bridge, href: '/tools/aftercare', group: 'samePage' },
  { key: 'letters', icon: 'mail', color: colors.plum, href: '/tools/letters', group: 'samePage', helpersOnly: true },
  { key: 'meeting', icon: 'people-circle', color: colors.bridge, href: '/tools/family-meeting', group: 'samePage' },
  { key: 'rehearse', icon: 'chatbubbles', color: colors.bridge, href: '/tools/rehearse', group: 'wellbeing', helpersOnly: true },
  { key: 'liveCoach', icon: 'ear', color: colors.plum, href: '/tools/live-coach', group: 'wellbeing' },
  { key: 'checkin', icon: 'heart', color: colors.coral, href: '/tools/check-in', group: 'wellbeing' },
  { key: 'wins', icon: 'trophy', color: colors.sunrise, href: '/tools/wins', group: 'wellbeing' },
  { key: 'professionals', icon: 'briefcase', color: colors.bridgeDeep, href: '/tools/professionals', group: 'samePage' },
  { key: 'care', icon: 'call', color: colors.bridge, href: '/tools/care-team', group: 'safety' },
  { key: 'crisis', icon: 'medkit', color: colors.coral, href: '/tools/crisis', group: 'safety' },
  { key: 'family', icon: 'person-add', color: colors.muted, href: '/tools/family', group: 'safety' },
];
