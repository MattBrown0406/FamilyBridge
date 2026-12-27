import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ALL_OFF, mountFile } from './helpers/familyFile';
import { readStarter, starterTopics } from '../src/lib/starterTopics';
import en from '../src/locales/en/pro.json';
import es from '../src/locales/es/pro.json';

test('Only recognized topics become task text in either language', () => {
  assert.deepEqual(Object.keys(en.starter.tasks), [...starterTopics]);
  assert.deepEqual(Object.keys(es.starter.tasks), [...starterTopics]);
  assert.deepEqual(readStarter(['home', 'money']), ['home', 'money']);
  for (const bad of [['home', 'home'], ['names'], ['support', null], {}, null]) assert.deepEqual(readStarter(bad), []);
});

test('An import only fills an empty task draft, with no assignment or write', () => {
  let writes = 0;
  const f = mountFile({
    params: { tab: 'tasks' },
    update: () => {
      writes++;
    },
  });
  const panel = () => f.all().find((n) => n.type === 'ReferralFitDraft')?.props;
  assert.equal(panel().link, 'l1');
  panel().fill('Test draft');
  assert.equal(panel().hasDraft, true);
  panel().fill('Should not replace');
  assert.equal(f.all().find((n) => n.props?.label === 'newTask').props.value, 'Test draft');
  assert.equal(writes, 0);
  for (const props of [{ mode: 'proDemo' }, { link: { scopes: ALL_OFF } }, { link: { kind: 'crisis' } }]) {
    const file = mountFile({ ...props, params: { tab: 'tasks' } });
    assert.equal(
      file.all().some((n) => n.type === 'ReferralFitDraft'),
      false,
    );
  }
});

test('Every approved topic has a bilingual plan step with editable guidance', async () => {
  const { suggestedStep } = await import('../src/lib/starterTopics');
  for (const topic of starterTopics) {
    const kind = suggestedStep(topic);
    for (const locale of [en, es]) assert.ok(locale.starter.plan[`${kind}Guide`].length > 20);
  }
  assert.equal(suggestedStep('money'), 'boundary');
  assert.equal(suggestedStep('accountability'), 'checkin');
  assert.equal(suggestedStep('personal'), 'goal');
  const f = mountFile({ params: { tab: 'tasks' } });
  const panel = () => f.all().find((n) => n.type === 'ReferralFitDraft')?.props;
  panel().fill('First task', 'Private draft guidance', 'week');
  assert.equal(f.all().find((n) => n.props?.label === 'starter.plan.guidance').props.value, 'Private draft guidance');
  panel().fill('Second', 'Replacement', 'tomorrow');
  assert.equal(f.all().find((n) => n.props?.label === 'starter.plan.guidance').props.value, 'Private draft guidance');
});
