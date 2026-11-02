// The web date/time field: its min falls on a 5-minute boundary, so with step 300 the browser's valid times are
// :00, :05… and a default on the hour (7:00 PM) is not a step mismatch.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadModule } from './helpers/module';

const field = () => {
  let props: any = null;
  const mod = loadModule('src/components/DateTimeField.web.tsx', {
    react: { createElement: (_t: string, p: any) => { props = p; return null; } },
    'react/jsx-runtime': { jsx: (type: any, p: any) => ({ type, props: p }), jsxs: (type: any, p: any) => ({ type, props: p }), Fragment: 'F' },
    'react-native': { View: 'V' }, '@/theme': { colors: {}, radius: {} },
  });
  return { mod, render: (value: Date, minimumDate?: Date) => { mod.DateTimeField({ value, onChange: () => {}, minimumDate }); return props; } };
};

test('min is "now" rounded up to the next 5 minutes, and a time on the hour is on a step from it', () => {
  const { render } = field();
  const now = new Date(2026, 10, 1, 18, 3, 20);
  const p = render(new Date(2026, 10, 1, 19, 0), now);
  assert.equal(p.step, 300);
  assert.equal(p.min, '2026-11-01T18:05');
  const minutes = (s: string) => { const [h, m] = s.slice(11).split(':').map(Number); return h * 60 + m; };
  assert.equal((minutes(p.value) - minutes(p.min)) % 5, 0, '7:00 PM is a whole number of steps after min');
  // Already on a boundary: unchanged. Without a minimum: none.
  assert.equal(render(new Date(2026, 10, 1, 19, 0), new Date(2026, 10, 1, 18, 5)).min, '2026-11-01T18:05');
  assert.equal(render(new Date(2026, 10, 1, 19, 0)).min, undefined);
  // Rounding across midnight.
  assert.equal(render(new Date(2026, 10, 2, 9, 0), new Date(2026, 10, 1, 23, 58)).min, '2026-11-02T00:00');
});

test('a year being typed (say 2) keeps a valid 4-digit value, and the input is named by its label', () => {
  let props: any = null;
  const { DateTimeField } = loadModule('src/components/DateTimeField.web.tsx', {
    react: { createElement: (_t: string, p: any) => { props = p; return null; } },
    'react/jsx-runtime': { jsx: (type: any, p: any) => ({ type, props: p }), jsxs: (type: any, p: any) => ({ type, props: p }), Fragment: 'F' },
    'react-native': { View: 'V' }, '@/theme': { colors: {}, radius: {} },
  });
  const typing = new Date(2026, 10, 1, 10, 30);
  typing.setFullYear(2); // what the browser reports after the first digit of a new year
  DateTimeField({ value: typing, onChange: () => {}, label: 'Expires' });
  assert.equal(props.value, '0002-11-01T10:30');
  assert.equal(props['aria-label'], 'Expires');
  DateTimeField({ value: new Date(2026, 10, 1, 10, 30), onChange: () => {} });
  assert.equal(props.value, '2026-11-01T10:30');
});
