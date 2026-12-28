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

test('A draft accepts only one current care stage, including at the 15 item limit', () => {
  const full = [...starterTopics.slice(0, 14), 'aftercare'];
  assert.deepEqual(readStarter(full), full);
  assert.deepEqual(readStarter(['transition', 'admission']), []);
  assert.deepEqual(readStarter([...full, 'acceptance']), []);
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
  assert.equal(f.all().find(n => n.type === 'PlanReview')?.props.link, 'l1');
  panel().fill('Test draft');
  assert.equal(panel().hasDraft, true);
  panel().fill('Should not replace');
  assert.equal(f.all().find((n) => n.props?.label === 'newTask').props.value, 'Test draft');
  assert.equal(writes, 0);
  for (const props of [{ mode: 'proDemo' }, { link: { scopes: ALL_OFF } }, { link: { kind: 'crisis' } }]) {
    const file = mountFile({ ...props, params: { tab: 'tasks' } });
    assert.equal(
      file.all().some((n) => n.type === 'ReferralFitDraft' || n.type === 'PlanReview'),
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

test('A late topic check leaves a manually started task and its audience untouched', () => {
  const f = mountFile({ params: { tab: 'tasks' } });
  const late = f.all().find((n) => n.type === 'ReferralFitDraft').props.fill;
  const audience = () => f.all().find((n) => Array.isArray(n.props?.options) && n.props.options.includes('m1')).props;
  audience().onChange('m1');
  f.all().find((n) => n.props?.label === 'newTask').props.onChangeText('Private call');
  late('Old topic', 'Unrelated advice', 'tomorrow');
  assert.equal(audience().value, 'm1');
  assert.equal(f.all().find((n) => n.props?.label === 'newTask').props.value, 'Private call');
  assert.equal(f.all().find((n) => n.props?.label === 'starter.plan.guidance').props.value, '');
});

test('One assignment per tap sequence, keeping the title and guidance together on refusal', async () => {
  let writes = 0;
  let finish!: (result: string) => void;
  const f = mountFile({ params: { tab: 'tasks' }, update: () => {
    writes++;
    return new Promise(resolve => { finish = resolve; });
  } });
  const field = (label: string) => f.all().find(n => n.props?.label === label).props;
  f.all().find(n => n.type === 'ReferralFitDraft').props.fill('Call', 'Together', 'week');
  const assign = f.all().find(n => n.props?.title === 'assign').props.onPress;
  const saved = assign();
  await assign();
  field('newTask').onChangeText('Different task');
  assert.equal(writes, 1);
  finish('refused');
  await saved;
  assert.equal(field('newTask').value, 'Call');
  assert.equal(field('starter.plan.guidance').value, 'Together');
  const retry = f.press('assign');
  finish('saved');
  await retry;
  assert.equal(writes, 2);
  assert.equal(field('newTask').value, '');
  assert.equal(field('starter.plan.guidance').value, '');
});
