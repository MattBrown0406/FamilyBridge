import type { Href } from 'expo-router';
import type { IconName } from '@/components/ui';
import { colors } from '@/theme';

export interface ToolDef {
  key: string;
  title: string;
  blurb: string;
  icon: IconName;
  color: string;
  href: Href;
  group: 'Accountability' | 'Getting on the same page' | 'Wellbeing & connection' | 'Safety & support';
}

export const TOOLS: ToolDef[] = [
  { key: 'finances', title: 'Money & Requests', blurb: 'Requests, votes, receipts, monthly limit', icon: 'wallet', color: colors.sage, href: '/tools/finances', group: 'Accountability' },
  { key: 'meetings', title: 'Meeting Tracker', blurb: 'AA, NA, SMART, Al-Anon — everyone logs', icon: 'people', color: colors.bridge, href: '/tools/meetings', group: 'Accountability' },
  { key: 'appointments', title: 'Appointments', blurb: 'Therapy, psychiatry, IOP, drug tests', icon: 'calendar', color: colors.coral, href: '/tools/appointments', group: 'Accountability' },
  { key: 'medications', title: 'Medications', blurb: 'Daily doses, adherence, refill alerts', icon: 'medical', color: colors.plum, href: '/tools/medications', group: 'Accountability' },
  { key: 'boundaries', title: 'Family Agreement', blurb: 'Boundaries everyone signs off on', icon: 'shield-checkmark', color: colors.plum, href: '/tools/boundaries', group: 'Getting on the same page' },
  { key: 'goals', title: 'Shared Goals', blurb: 'Personal + family goals with steps', icon: 'flag', color: colors.sunrise, href: '/tools/goals', group: 'Getting on the same page' },
  { key: 'relapse', title: 'Relapse Response Plan', blurb: 'Warning signs + who does what', icon: 'git-branch', color: colors.coral, href: '/tools/relapse-plan', group: 'Getting on the same page' },
  { key: 'meeting', title: 'Family Meeting', blurb: 'Weekly agenda anyone can add to', icon: 'people-circle', color: colors.bridge, href: '/tools/family-meeting', group: 'Getting on the same page' },
  { key: 'checkin', title: 'Daily Check-in', blurb: 'Mood, stress, cravings, self-care', icon: 'heart', color: colors.coral, href: '/tools/check-in', group: 'Wellbeing & connection' },
  { key: 'wins', title: 'Wins Wall', blurb: 'Celebrate progress — big and small', icon: 'trophy', color: colors.sunrise, href: '/tools/wins', group: 'Wellbeing & connection' },
  { key: 'care', title: 'Care Team', blurb: 'Therapists, sponsor, program contacts', icon: 'call', color: colors.bridge, href: '/tools/care-team', group: 'Safety & support' },
  { key: 'crisis', title: 'Crisis & Safety', blurb: '911, 988, Narcan steps, SAMHSA', icon: 'medkit', color: colors.coral, href: '/tools/crisis', group: 'Safety & support' },
  { key: 'family', title: 'Family Members', blurb: 'Who is in your circle + switch view', icon: 'person-add', color: colors.muted, href: '/tools/family', group: 'Safety & support' },
];
