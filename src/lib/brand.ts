import type { FamilyCare, Organization } from '../types';
import { serverNowMs } from './serverClock';

/** What a white-labeled family sees instead of FamilyBridge's own look. */
export interface Brand {
  orgId: string;
  name: string;
  logoUrl?: string;
  primary: string;
  primaryDeep: string;
  primarySoft: string;
  accent?: string;
}

const HEX = /^#[0-9a-f]{6}$/i;
const rgb = (hex: string) => [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16));
const toHex = (c: number[]) => `#${c.map((v) => Math.round(Math.max(0, Math.min(255, v))).toString(16).padStart(2, '0')).join('')}`.toUpperCase();
export const mix = (a: string, b: string, t: number) => { const x = rgb(a), y = rgb(b); return toHex(x.map((v, i) => v + (y[i] - v) * t)); };

function luminance(hex: string) {
  const [r, g, b] = rgb(hex).map((v) => { const s = v / 255; return s <= 0.03928 ? s / 12.92 : ((s + 0.055) / 1.055) ** 2.4; });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
export function contrast(a: string, b: string) {
  const [x, y] = [luminance(a), luminance(b)].sort((p, q) => q - p);
  return (x + 0.05) / (y + 0.05);
}

/** Darken a brand color until white text on it is readable (WCAG AA, 4.5:1). */
export function readable(hex: string): string {
  let c = hex.toUpperCase();
  for (let i = 0; i < 20 && contrast(c, '#FFFFFF') < 4.5; i++) c = mix(c, '#000000', 0.08);
  return c;
}

export const isHex = (s: string | undefined | null): s is string => !!s && HEX.test(s);

export function brandPalette(primary: string) {
  const p = readable(primary);
  return { primary: p, primaryDeep: mix(p, '#000000', 0.32), primarySoft: mix(p, '#FFFFFF', 0.88) };
}

/** Logo paths are storage paths (live) or local/remote URIs (demo, preview). */
export function logoUrl(path: string | undefined, supabaseUrl = process.env.EXPO_PUBLIC_SUPABASE_URL): string | undefined {
  if (!path) return undefined;
  if (/^(https?|file|blob|data):/.test(path)) return path;
  return supabaseUrl ? `${supabaseUrl}/storage/v1/object/public/branding/${path}` : undefined;
}

/** White label is included for every practice: its brand shows once it sets a logo or color. */
export function brandFor(o: Organization): Brand | null {
  const logo = logoUrl(o.brandLogoPath);
  if (!isHex(o.brandPrimary) && !logo) return null;
  const pal = brandPalette(isHex(o.brandPrimary) ? o.brandPrimary : '#1F6F78');
  return { orgId: o.id, name: o.brandName?.trim() || o.name, logoUrl: logo, ...pal, accent: isHex(o.brandAccent) ? o.brandAccent : undefined };
}

/**
 * The brand a family sees: the white-labeled practice they've been connected to longest
 * (ongoing links only — never a 24-hour SOS session). "Longest" counts from this connection's start (connectedAt): a
 * practice the family left and came back to keeps its link row and its first created_at, and would otherwise outrank
 * one the family has been with all along.
 */
export function familyBrand(care: FamilyCare | undefined, now = Date.now()): Brand | null {
  if (!care) return null;
  const links = care.links
    .filter((l) => l.status === 'active' && l.kind !== 'crisis' && (!l.expiresAt || new Date(l.expiresAt).getTime() > serverNowMs(now)))
    .sort((a, b) => (a.connectedAt ?? a.createdAt).localeCompare(b.connectedAt ?? b.createdAt) || a.createdAt.localeCompare(b.createdAt));
  for (const l of links) {
    const org = care.orgs.find((o) => o.id === l.orgId);
    const b = org && brandFor(org);
    if (b) return b;
  }
  return null;
}

/**
 * Logo files that a just-saved branding change left behind: the logo that was saved before and any picked in this
 * session but not kept. Only the practice's own storage paths (`<org id>/…`, the folder its owners may delete in), never
 * a URI or a path that climbs out of the folder, and never the logo now in use.
 */
export function staleLogos(orgId: string, inUse: string | null | undefined, ...candidates: (string | null | undefined)[]): string[] {
  const own = (p: string | null | undefined): p is string => !!p && p.startsWith(`${orgId}/`) && !p.includes('..') && !/^[a-z]+:/i.test(p);
  return [...new Set(candidates.filter(own))].filter((p) => p !== inUse);
}
