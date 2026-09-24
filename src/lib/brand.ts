import type { FamilyCare, Organization } from '../types';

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

/** White label is on with the add-on, or included in the Organization plan. */
export const whiteLabelActive = (o: Pick<Organization, 'whiteLabelUntil' | 'plan' | 'planUntil'>, now = Date.now()) =>
  (!!o.whiteLabelUntil && new Date(o.whiteLabelUntil).getTime() > now) || (o.plan === 'organization' && !!o.planUntil && new Date(o.planUntil).getTime() > now);

export function brandFor(o: Organization, now = Date.now()): Brand | null {
  if (!whiteLabelActive(o, now) || o.isCrisisLine) return null;
  const logo = logoUrl(o.brandLogoPath);
  if (!isHex(o.brandPrimary) && !logo) return null;
  const pal = brandPalette(isHex(o.brandPrimary) ? o.brandPrimary : '#1F6F78');
  return { orgId: o.id, name: o.brandName?.trim() || o.name, logoUrl: logo, ...pal, accent: isHex(o.brandAccent) ? o.brandAccent : undefined };
}

/**
 * The brand a family sees: the white-labeled practice they've been connected to longest
 * (ongoing links only — never a 24-hour SOS session).
 */
export function familyBrand(care: FamilyCare | undefined, now = Date.now()): Brand | null {
  if (!care) return null;
  const links = care.links
    .filter((l) => l.status === 'active' && l.kind !== 'crisis' && (!l.expiresAt || new Date(l.expiresAt).getTime() > now))
    .sort((a, b) => a.createdAt.localeCompare(b.createdAt));
  for (const l of links) {
    const org = care.orgs.find((o) => o.id === l.orgId);
    const b = org && brandFor(org, now);
    if (b) return b;
  }
  return null;
}
