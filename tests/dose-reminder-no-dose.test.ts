// A dose reminder for a med saved with no dose starts with the tap hint, not "— tap to check it off".
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadModule } from './helpers/module';
import { todayReminders } from './helpers/todayReminders';

const { doseBodyText } = loadModule('src/lib/reminders.ts', {
    '@/lib/todayReminders': todayReminders(),
  'expo-notifications': {}, 'react-native': { Platform: { OS: 'ios' } }, '@/lib/dates': { dayKey: () => '', parseDay: () => new Date() }, '@/lib/safety': { kitsToRemind: () => [], myDays: () => [] },
});

for (const lng of ['en', 'es']) {
  const strings = JSON.parse(readFileSync(`src/locales/${lng}/reminders.json`, 'utf8'));
  const t = (key: string, o: Record<string, unknown> = {}) => String(strings[key.replace('reminders:', '')]).replace(/\{\{(\w+)\}\}/g, (_m, k) => String(o[k]));
  test(`${lng}: a dose reminder with a blank dose has no leading dash`, () => {
    for (const dose of ['', '   ', undefined]) {
      const body = doseBodyText(t, dose);
      assert.ok(!/^\s*[—-]/.test(body) && !body.includes('undefined'), body);
      assert.equal(body, strings.doseBodyNoDose);
    }
    assert.equal(doseBodyText(t, ' 10 mg '), strings.doseBody.replace('{{dose}}', '10 mg'));
  });
}

test('the app\'s dose reminders use it', () => {
  assert.match(readFileSync('app/_layout.tsx', 'utf8'), /doseBody: \(dose\) => doseBodyText\(t, dose\)/);
});
