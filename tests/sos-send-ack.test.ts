import test from 'node:test';
import assert from 'node:assert/strict';
import en from '../src/locales/en/crisis.json';
import es from '../src/locales/es/crisis.json';

test('SOS save acknowledgment describes the urgent thread, not device notification delivery', () => {
  for (const { sos } of [en, es]) {
    assert.match(sos.sent, /\{\{name\}\}/);
    assert.match(sos.sent, /urgen/i);
    assert.doesNotMatch(sos.sent + ' ' + sos.careTeamNote, /notified|alert everyone|avisamos|le llegan a todo/i);
    assert.match(sos.careTeamNote, /911/);
  }
});
