// Sign-in and onboarding scroll the focused field and the submit button above the keyboard (as Screen does), so on
// small iPhones the keyboard doesn't cover the lower fields.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

for (const f of ['app/welcome.tsx', 'app/onboarding.tsx']) {
  test(`${f} scrolls with the keyboard`, () => {
    const src = readFileSync(f, 'utf8');
    assert.match(src, /import \{ KeyboardAwareScrollView \} from 'react-native-keyboard-controller';/);
    assert.match(src, /<KeyboardAwareScrollView contentContainerStyle=\{styles\.wrap\} keyboardShouldPersistTaps="handled" bottomOffset=\{24\}>/);
    assert.doesNotMatch(src.replace(/KeyboardAwareScrollView/g, ''), /ScrollView/);
  });
}
