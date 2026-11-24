// The photo pickers (receipts, practice logo) take images only: a file that isn't one says so, not "a smaller PDF".
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

test('receipt and logo pickers say what they take for a file they can\'t', () => {
  // A receipt (proof for money requests) may be a photo, a screenshot or, for a bill, a PDF: the message says so.
  const receipt = readFileSync('src/components/ReceiptAttach.tsx', 'utf8');
  assert.match(receipt, /if \(m === 'unsupported'\) setErr\(t\('fileOnly'\)\);/);
  for (const lang of ['en', 'es']) assert.match(JSON.parse(readFileSync(`src/locales/${lang}/receipts.json`, 'utf8')).fileOnly, /PDF/, lang);
  const brand = readFileSync('src/components/pro/BrandingCard.tsx', 'utf8');
  assert.match(brand, /pickWebImages\(LOGO_TYPES, false\)[\s\S]{0,80}catch \{\s*return setMsg\(\{ ok: false, text: t\('common:errors\.imageOnly'\) \}\);/);
  for (const f of [receipt, brand]) assert.ok(!f.includes('common:errors.docUnreadable'), 'no PDF wording on a photo picker');
  for (const lang of ['en', 'es']) {
    const text = JSON.parse(readFileSync(`src/locales/${lang}/common.json`, 'utf8')).errors.imageOnly;
    assert.ok(text && /JPG/.test(text) && !/PDF/.test(text), lang);
  }
});
