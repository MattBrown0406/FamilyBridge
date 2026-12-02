import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { brandPalette, contrast, familyBrand, readable, staleLogos } from '../src/lib/brand';
import type { FamilyCare, Organization } from '../src/types';

const NOW = Date.UTC(2026, 8, 25);
const org = (id: string, extra: Partial<Organization> = {}): Organization => ({ id, name: id, kind: 'interventionist', ...extra });
const link = (orgId: string, createdAt: string, extra = {}) => ({ id: `l-${orgId}`, familyId: 'f', orgId, status: 'active' as const, scopes: {} as never, guidance: '', createdAt, ...extra });
const care = (orgs: Organization[], links: ReturnType<typeof link>[]): FamilyCare => ({ orgs, links, staff: [], tasks: [], messages: [], sessions: [], access: [] });

test('light brand colors are darkened until white text is readable', () => {
  const c = readable('#FFD54F');
  assert.ok(contrast(c, '#FFFFFF') >= 4.5, c);
  assert.equal(readable('#1F6F78'), '#1F6F78');
  const p = brandPalette('#8FC1E8');
  assert.ok(contrast(p.primary, '#FFFFFF') >= 4.5);
  assert.ok(contrast(p.primaryDeep, '#FFFFFF') > contrast(p.primary, '#FFFFFF'));
});

test('every practice can white label: the brand shows once a logo or color is set', () => {
  const branded = org('a', { brandPrimary: '#2B4C8C', brandName: 'Harbor' });
  assert.equal(familyBrand(care([branded], [link('a', '2026-01-01')]), NOW)?.name, 'Harbor');
  const unbranded = org('a');
  assert.equal(familyBrand(care([unbranded], [link('a', '2026-01-01')]), NOW), null, 'no logo or color set yet');
});

test('the longest-connected branded practice wins; SOS sessions and revoked links never brand', () => {
  const a = org('a', { brandPrimary: '#2B4C8C' });
  const b = org('b', { brandPrimary: '#8E3B5E' });
  assert.equal(familyBrand(care([a, b], [link('b', '2026-03-01'), link('a', '2026-05-01')]), NOW)?.orgId, 'b');
  assert.equal(familyBrand(care([b], [link('b', '2026-03-01', { kind: 'crisis' })]), NOW), null);
  assert.equal(familyBrand(care([b], [link('b', '2026-03-01', { status: 'revoked' })]), NOW), null);
});

test("the crisis-line practice brands the app for its ongoing clients", () => {
  const f = org('f', { brandPrimary: '#0E5A8A', isCrisisLine: true });
  assert.equal(familyBrand(care([f], [link('f', '2026-01-01')]), NOW)?.orgId, 'f');
});

test('a saved logo change deletes the old logo files, never the one in use or anything outside the practice folder', () => {
  const O = '6f1c0a52-0000-4000-8000-000000000001';
  // Replace: the old saved logo and an unkept pick go; the new one stays.
  assert.deepEqual(staleLogos(O, `${O}/logo-3.png`, `${O}/logo-1.png`, null, `${O}/logo-2.png`, `${O}/logo-3.png`), [`${O}/logo-1.png`, `${O}/logo-2.png`]);
  // Remove: nothing is in use, so the old logo goes.
  assert.deepEqual(staleLogos(O, null, `${O}/logo-1.png`), [`${O}/logo-1.png`]);
  // Saving with the same logo deletes nothing; duplicates are named once.
  assert.deepEqual(staleLogos(O, `${O}/logo-1.png`, `${O}/logo-1.png`, `${O}/logo-1.png`), []);
  assert.deepEqual(staleLogos(O, null, `${O}/a.png`, `${O}/a.png`), [`${O}/a.png`]);
  // Demo URIs, another practice's folder and paths that climb out are never deleted.
  assert.deepEqual(staleLogos(O, null, 'https://example.org/logo.png', 'file:///tmp/x.jpg', `other/logo.png`, `${O}/../other/logo.png`, undefined, ''), []);
});

test('BrandingCard deletes replaced and removed logos only after the save, best-effort, as the owner the policy allows', () => {
  const src = readFileSync('src/components/pro/BrandingCard.tsx', 'utf8');
  const save = src.slice(src.indexOf('const save = async'));
  const update = save.indexOf(".from('organizations')");
  const remove = save.indexOf(".from('branding').remove(");
  assert.ok(update > 0 && remove > update, 'the delete comes after the organization row is saved');
  assert.ok(save.slice(update, remove).includes('if (error) throw error;'), 'a failed save deletes nothing');
  assert.match(save, /\.select\('brand_logo_path'\)/, 'the delete goes by the path the row now holds');
  assert.match(save, /staleLogos\(org\.id, inUse,/);
  assert.match(save, /void sb\.storage\.from\('branding'\)\.remove\(stale\)\.then\(\(\) => undefined, \(\) => undefined\)/, 'not awaited, and a failed delete is swallowed');
  assert.match(src, /uploaded\.current\.push\(path\)/, 'picks that are replaced before a save are cleaned up too');
  // The storage layout and policy: logos live under <org id>/, and only that practice's owners may delete there,
  // the same people the org_update policy and this card (shown to owners only) allow to change branding.
  const wl = readFileSync('supabase/migrations/20261002000000_white_label.sql', 'utf8');
  assert.match(wl, /create policy branding_delete on storage\.objects for delete to authenticated\s+using \(bucket_id = 'branding' and public\.is_org_owner\(\(\(storage\.foldername\(name\)\)\[1\]\)::uuid\)\)/);
  assert.match(src, /const path = `\$\{org\.id\}\/logo-/);
  assert.match(readFileSync('app/pro/(tabs)/practice.tsx', 'utf8'), /owner \? <BrandingCard \/> : null/);
});

test('two branded practices: the one the family has been with longest this time, not the one whose first link is oldest', () => {
  const a = org('a', { brandPrimary: '#2B4C8C', brandName: 'Left and came back' });
  const b = org('b', { brandPrimary: '#7A1F3D', brandName: 'There all along' });
  // The family first connected with A in January, left, connected with B in March, and came back to A in September:
  // A's link row (and its created_at) is the January one, with this connection's start in connectedAt.
  const links = [link('a', '2026-01-05T00:00:00.000Z', { connectedAt: '2026-09-20T00:00:00.000Z' }), link('b', '2026-03-01T00:00:00.000Z', { connectedAt: '2026-03-01T00:00:00.000Z' })];
  assert.equal(familyBrand(care([a, b], links), NOW)?.name, 'There all along');
  // A link from before connectedAt was recorded counts from when it was made, as before.
  assert.equal(familyBrand(care([a, b], [link('a', '2026-01-05T00:00:00.000Z'), link('b', '2026-03-01T00:00:00.000Z')]), NOW)?.name, 'Left and came back');
});
