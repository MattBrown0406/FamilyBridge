import { test } from 'node:test';
import assert from 'node:assert/strict';
import { brandPalette, contrast, familyBrand, readable } from '../src/lib/brand';
import type { FamilyCare, Organization } from '../src/types';

const NOW = Date.UTC(2026, 8, 25);
const future = new Date(NOW + 30 * 864e5).toISOString();
const past = new Date(NOW - 864e5).toISOString();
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

test('family sees the brand only while the practice has white label', () => {
  const on = org('a', { brandPrimary: '#2B4C8C', brandName: 'Harbor', whiteLabelUntil: future });
  assert.equal(familyBrand(care([on], [link('a', '2026-01-01')]), NOW)?.name, 'Harbor');
  const expired = org('a', { brandPrimary: '#2B4C8C', whiteLabelUntil: past });
  assert.equal(familyBrand(care([expired], [link('a', '2026-01-01')]), NOW), null);
  const unbranded = org('a', { whiteLabelUntil: future });
  assert.equal(familyBrand(care([unbranded], [link('a', '2026-01-01')]), NOW), null, 'no logo or color set yet');
});

test('the longest-connected white-label practice wins; SOS sessions and revoked links never brand', () => {
  const a = org('a', { brandPrimary: '#2B4C8C', whiteLabelUntil: future });
  const b = org('b', { brandPrimary: '#8E3B5E', whiteLabelUntil: future });
  assert.equal(familyBrand(care([a, b], [link('b', '2026-03-01'), link('a', '2026-05-01')]), NOW)?.orgId, 'b');
  assert.equal(familyBrand(care([b], [link('b', '2026-03-01', { kind: 'crisis' })]), NOW), null);
  assert.equal(familyBrand(care([b], [link('b', '2026-03-01', { status: 'revoked' })]), NOW), null);
});

test('the Organization plan includes white label', () => {
  const o = org('a', { brandPrimary: '#2B4C8C', plan: 'organization', planUntil: future });
  assert.equal(familyBrand(care([o], [link('a', '2026-01-01')]), NOW)?.orgId, 'a');
  const solo = org('a', { brandPrimary: '#2B4C8C', plan: 'solo', planUntil: future });
  assert.equal(familyBrand(care([solo], [link('a', '2026-01-01')]), NOW), null);
});
