import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadModule } from './helpers/module';

const { parseAmount } = loadModule('src/components/amount.ts', {});
const { centsAmount } = loadModule('src/lib/limits.ts', {});
const amount = (s: string) => centsAmount(parseAmount(s));

test('a pasted negative, range, or misgrouped value cannot become a positive request', () => {
  for (const s of ['-$12.50', '(25)', '10–20', '1e3', '12,3,4', '2..5', '4,00.01']) assert.equal(amount(s), null, s);
});
test('money retains its localized separators, currency symbol, and decimal rounding', () => {
  for (const [s, n] of [['$1,200.50', 1200.5], ['1.200,50', 1200.5], ['.75', .75], ['0.005', .01], ['10.0750', 10.08]] as const) assert.equal(amount(s), n, s);
});
