// The practice's activity feed: "approved" or "declined" is dated when it was decided, not when it was asked for.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadModule } from './helpers/module';

test('money activity: pending at createdAt, decided at decidedAt (createdAt when it is missing)', () => {
  const { moneyEventAt } = loadModule('src/lib/financeRules.ts', {});
  assert.equal(typeof moneyEventAt, 'function');
  const asked = '2026-10-20T10:00:00Z';
  const decided = '2026-10-31T18:00:00Z';
  assert.equal(moneyEventAt({ status: 'pending', createdAt: asked, decidedAt: undefined }), asked);
  assert.equal(moneyEventAt({ status: 'approved', createdAt: asked, decidedAt: decided }), decided);
  assert.equal(moneyEventAt({ status: 'declined', createdAt: asked, decidedAt: decided }), decided);
  assert.equal(moneyEventAt({ status: 'approved', createdAt: asked, decidedAt: undefined }), asked);
  // The family file's feed uses it for the money_* items.
  const src = readFileSync('app/pro/family/[id].tsx', 'utf8');
  assert.match(src, /f\.financeRequests\.forEach\(\(x\) => items\.push\(\{ at: moneyEventAt\(x\), icon: 'wallet'/);
});
