import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadModule } from './helpers/module';

// Year-end audit: a Professional demo cached by the live 6.1 build says version 1 but has no Together or safety lists,
// and the family file then throws (TogetherSummary reads f.trustSteps, currentPact reads s.pacts[0]).
const react = { createContext: () => ({ Provider: 'p' }) };
const { usableProDemo } = loadModule('src/store/ProStore.tsx', {
  react, 'react/jsx-runtime': {}, 'react-native': {}, '@/lib/errors': {}, '@/lib/id': {}, '@/lib/notify': {}, '@/lib/serverClock': {}, '@/lib/supabase': {},
  '@react-native-async-storage/async-storage': {}, '@/data/proSeed': {}, '@/store/FamilyStore': {}, '@/store/proSync': {},
});
const family = { drugTests: [], pacts: [], signatures: [], trustSteps: [], asks: [], naloxoneKits: [], locationCheckins: [], documents: [] };
const demo = (cases: unknown[]) => ({ version: 1, staff: [], tasks: [], messages: [], cases });

test('a saved Professional demo is used only if the screens can show it', () => {
  assert.equal(usableProDemo(demo([{ family }])), true);
  assert.equal(usableProDemo(demo([])), true);
  const { pacts: _p, trustSteps: _t, naloxoneKits: _n, ...from61 } = family;
  assert.equal(usableProDemo(demo([{ family }, { family: from61 }])), false, 'one old family is enough');
  assert.equal(usableProDemo(demo([{}])), false);
  assert.equal(usableProDemo(demo([null])), false);
  assert.equal(usableProDemo({ ...demo([{ family }]), version: 2 }), false);
  assert.equal(usableProDemo({ version: 1 }), false);
  assert.equal(usableProDemo(null), false);
});
