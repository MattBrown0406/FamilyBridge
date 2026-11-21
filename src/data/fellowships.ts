import type { MeetingType } from '@/types';

/** Fellowships whose meeting lists are open, so the app can search them itself (functions/meetings). */
export type SearchKey = 'aa' | 'na' | 'dharma' | 'cma' | 'refuge';

export type FellowshipKey =
  | 'aa' | 'na' | 'smart' | 'dharma' | 'refuge' | 'celebrate' | 'cma' | 'ca' | 'ma' | 'ha' | 'lifering' | 'wfs'
  | 'alanon' | 'alateen' | 'naranon' | 'pal' | 'fa' | 'smartFamily' | 'aca' | 'coda';

export interface Fellowship {
  key: FellowshipKey;
  /** Who it is for: the person in recovery, or the people who love them. */
  audience: 'recovery' | 'family';
  /** Set when the app can search this fellowship's in-person meetings by place. */
  search?: SearchKey;
  /** The app can also list this fellowship's online meetings by start time. */
  onlineSearch?: boolean;
  /** The fellowship's own meeting finder. */
  find: string;
  /** Its own page of online meetings, when it has one. */
  online?: string;
  /** How a meeting found here is logged in the Meeting Tracker. */
  logAs: MeetingType;
}

/**
 * Names and blurbs are in the `finder` namespace under `groups.<key>`. Every address is the fellowship's own site,
 * checked live 2026-11-15 (CoDA's and Marijuana Anonymous's sites refuse automated checks, so those two are as the
 * fellowships publish them, unchecked). Family groups come with no open list: Al-Anon, Nar-Anon, PAL, Families
 * Anonymous and SMART keep theirs on their own sites, so the app links there.
 */
export const FELLOWSHIPS: Fellowship[] = [
  { key: 'aa', audience: 'recovery', search: 'aa', onlineSearch: true, find: 'https://www.aa.org/find-aa', online: 'https://aa-intergroup.org/meetings/', logAs: 'AA' },
  { key: 'na', audience: 'recovery', search: 'na', find: 'https://na.org/meetingsearch/', online: 'https://virtual-na.org/', logAs: 'NA' },
  { key: 'smart', audience: 'recovery', find: 'https://meetings.smartrecovery.org/meetings/', logAs: 'SMART' },
  { key: 'dharma', audience: 'recovery', search: 'dharma', onlineSearch: true, find: 'https://recoverydharma.org/meetings/', logAs: 'Other' },
  { key: 'refuge', audience: 'recovery', search: 'refuge', onlineSearch: true, find: 'https://refugerecoverymeetings.org/meetings/', logAs: 'Other' },
  { key: 'celebrate', audience: 'recovery', find: 'https://celebraterecovery.com/', logAs: 'Celebrate Recovery' },
  { key: 'cma', audience: 'recovery', search: 'cma', onlineSearch: true, find: 'https://www.crystalmeth.org/cma-meetings/', logAs: 'Other' },
  { key: 'ca', audience: 'recovery', find: 'https://ca.org/meetings/', logAs: 'Other' },
  { key: 'ma', audience: 'recovery', find: 'https://marijuana-anonymous.org/find-a-meeting/', logAs: 'Other' },
  { key: 'ha', audience: 'recovery', find: 'https://heroinanonymous.org/meetings/', logAs: 'Other' },
  { key: 'lifering', audience: 'recovery', find: 'https://lifering.org/meeting-menu/meetings-and-verifications/', logAs: 'Other' },
  { key: 'wfs', audience: 'recovery', find: 'https://meetings.womenforsobriety.org/meetings/', logAs: 'Other' },
  { key: 'alanon', audience: 'family', find: 'https://al-anon.org/al-anon-meetings/find-an-al-anon-meeting/', online: 'https://meetings.al-anon.org/electronic-meeting-page/', logAs: 'Al-Anon' },
  { key: 'naranon', audience: 'family', find: 'https://nar-anon.org/find-a-meeting/', online: 'https://nar-anon.org/virtual-naranon-meetings/', logAs: 'Nar-Anon' },
  { key: 'pal', audience: 'family', find: 'https://palgroup.org/meeting-finder/', online: 'https://palgroup.org/pal-virtual-meetings/', logAs: 'Other' },
  { key: 'fa', audience: 'family', find: 'https://familiesanonymous.org/meetings/meeting-directories/', logAs: 'Other' },
  { key: 'smartFamily', audience: 'family', find: 'https://smartrecovery.org/family', logAs: 'CRAFT group' },
  { key: 'alateen', audience: 'family', find: 'https://al-anon.org/al-anon-meetings/find-an-alateen-meeting/', logAs: 'Al-Anon' },
  { key: 'aca', audience: 'family', find: 'https://adultchildren.org/meeting-search/', logAs: 'Other' },
  { key: 'coda', audience: 'family', find: 'https://coda.org/find-a-meeting/', logAs: 'Other' },
];

/** AA's own app has every local office's list, including the ones that aren't open to other apps. */
export const AA_MEETING_GUIDE = 'https://www.aa.org/meeting-guide-app';

export const fellowship = (key: FellowshipKey): Fellowship => FELLOWSHIPS.find((f) => f.key === key)!;
