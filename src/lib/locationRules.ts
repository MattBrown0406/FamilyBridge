import type { FamilyState, LocationCheckin, LocationRequest, Member } from '../types';

/** The location parts of a family with nothing in them yet. */
export const emptyLocation = (): Pick<FamilyState, 'locationSharing' | 'locationRequests' | 'locationCheckins'> => ({
  locationSharing: [],
  locationRequests: [],
  locationCheckins: [],
});

const HOUR = 3600e3;
/** A check-in can be checked out of for this long (the server's own limit). */
export const CHECKOUT_HOURS = 12;
/** How many times one person can be asked in a day (the server's own limit). */
export const ASKS_PER_DAY = 6;

/** A request nobody answered in time reads as lapsed (the server refuses a late answer). */
export type RequestState = LocationRequest['status'] | 'expired';
export const requestState = (r: LocationRequest, nowMs: number): RequestState =>
  r.status === 'pending' && new Date(r.expiresAt).getTime() <= nowMs ? 'expired' : r.status;

/** Requests waiting for this person's answer, newest first. */
export const waitingFor = (s: Pick<FamilyState, 'locationRequests'>, memberId: string, nowMs: number): LocationRequest[] =>
  s.locationRequests.filter((r) => r.targetId === memberId && requestState(r, nowMs) === 'pending').sort((a, b) => b.createdAt.localeCompare(a.createdAt));

/** Whether this person has said the family may ask where they are. */
export const sharingOn = (s: Pick<FamilyState, 'locationSharing'>, memberId: string): boolean =>
  s.locationSharing.some((x) => x.memberId === memberId);

/**
 * Who `me` may ask: only helpers ask, and only someone with their own account who has turned sharing on. The person in
 * recovery asks nobody, so a helper's whereabouts never reach them.
 */
export function canAsk(s: Pick<FamilyState, 'locationSharing' | 'members'>, me: Member, demo = false): Member[] {
  if (me.role === 'recovery' || me.role === 'professional') return [];
  // The demo's family has no accounts: there everyone who turned it on counts.
  return s.members.filter((m) => m.id !== me.id && !m.left && m.status !== 'pending' && m.role !== 'professional' && (demo || !!m.userId) && sharingOn(s, m.id));
}

/** Why `me` can't ask `target` right now, or null when they can. */
export function askBlocked(s: Pick<FamilyState, 'locationRequests'>, meId: string, targetId: string, nowMs: number): 'waiting' | 'limit' | null {
  if (s.locationRequests.some((r) => r.requesterId === meId && r.targetId === targetId && requestState(r, nowMs) === 'pending')) return 'waiting';
  // Only my own requests are known here (nobody reads anyone else's): the server counts everyone's.
  const mine = s.locationRequests.filter((r) => r.requesterId === meId && r.targetId === targetId && nowMs - new Date(r.createdAt).getTime() < 24 * HOUR);
  return mine.length >= ASKS_PER_DAY ? 'limit' : null;
}

/** This person's check-in that can still be checked out of, if any (the newest). */
export function openCheckin(s: Pick<FamilyState, 'locationCheckins'>, memberId: string, nowMs: number): LocationCheckin | undefined {
  return s.locationCheckins
    .filter((c) => c.memberId === memberId && !c.outAt && nowMs - new Date(c.at).getTime() < CHECKOUT_HOURS * HOUR)
    .sort((a, b) => b.at.localeCompare(a.at))[0];
}

/**
 * A point the phone gave only roughly (its owner has "Precise Location" off: the point can be miles out). It is shown
 * as an area, never as a street.
 */
export const APPROX_METERS = 500;
export const isApproximate = (accuracyM: number | undefined | null): boolean => typeof accuracyM === 'number' && accuracyM > APPROX_METERS;

/** Whole minutes between check-in and check-out; undefined while still checked in. */
export const stayMinutes = (c: LocationCheckin): number | undefined =>
  c.outAt ? Math.max(0, Math.round((new Date(c.outAt).getTime() - new Date(c.at).getTime()) / 60e3)) : undefined;

/** The check-in recorded for a meeting log, if there is one. */
export const checkinFor = (s: Pick<FamilyState, 'locationCheckins'>, meetingLogId: string): LocationCheckin | undefined =>
  s.locationCheckins.find((c) => c.meetingLogId === meetingLogId);

const RAD = Math.PI / 180;
/** Straight-line miles between two points. */
export function milesBetween(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const dLat = (b.lat - a.lat) * RAD;
  const dLng = (b.lng - a.lng) * RAD;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a.lat * RAD) * Math.cos(b.lat * RAD) * Math.sin(dLng / 2) ** 2;
  return 3958.8 * 2 * Math.asin(Math.min(1, Math.sqrt(h)));
}

/**
 * A point rounded to about a kilometer: what a meeting search sends, so a person's exact position never leaves their
 * phone to look up meetings.
 */
export const coarse = (p: { lat: number; lng: number }): { lat: number; lng: number } => ({
  lat: Math.round(p.lat * 100) / 100,
  lng: Math.round(p.lng * 100) / 100,
});

/** A maps address for a point (opened in the phone's maps app or browser). */
export function mapsUrl(p: { lat: number; lng: number }, label = '', ios = false): string {
  const at = `${p.lat.toFixed(5)},${p.lng.toFixed(5)}`;
  return ios ? `https://maps.apple.com/?ll=${at}&q=${encodeURIComponent(label || at)}` : `https://www.google.com/maps/search/?api=1&query=${at}`;
}

/** A maps address for a street address (a meeting's). */
export const mapsSearchUrl = (address: string, ios = false): string =>
  ios ? `https://maps.apple.com/?q=${encodeURIComponent(address)}` : `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(address)}`;
