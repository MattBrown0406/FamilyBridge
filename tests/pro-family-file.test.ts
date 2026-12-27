// The practice's family file: refused saves keep what was typed, the access log says only what was really opened, and
// a 24-hour SOS link gets no ongoing-care tools the family has no screen for.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ALL_OFF, ALL_ON, mountFile } from './helpers/familyFile';

const later = () => { let resolve!: (v: any) => void; const promise = new Promise((r) => { resolve = r; }); return { promise, resolve }; };

test('Tasks: a refused task keeps the title and says so', async () => {
  const save = later();
  const f = mountFile({ update: () => save.promise, params: { tab: 'tasks' } });
  f.all().find((n) => n.props?.label === 'newTask').props.onChangeText('Call the program');
  const adding = f.press('assign');
  assert.equal(f.all().find((n) => n.props?.label === 'newTask').props.editable, false);
  save.resolve('refused'); await adding;
  assert.equal(f.all().find((n) => n.props?.label === 'newTask').props.value, 'Call the program');
  assert.ok(f.says('notSavedKept'));
});

test('Notes: a refused note puts the text back and says so; a saved one leaves the box empty', async () => {
  let f = mountFile({ update: async () => 'refused', params: { tab: 'notes' } });
  f.all().find((n) => n.type === 'TextInput').props.onChangeText('private note');
  await f.press('addNote');
  assert.equal(f.all().find((n) => n.type === 'TextInput').props.value, 'private note');
  assert.ok(f.says('notSavedKept'));
  f = mountFile({ update: async () => 'saved', params: { tab: 'notes' } });
  f.all().find((n) => n.type === 'TextInput').props.onChangeText('private note');
  await f.press('addNote');
  assert.equal(f.all().find((n) => n.type === 'TextInput').props.value, '');
  assert.ok(!f.says('notSavedKept'));
});

test('Session recap: the box stays open with the text on a refusal and closes once saved', async () => {
  const session = { id: 's1', at: '2026-10-01T00:00:00Z', status: 'attended', staffId: 's1' };
  const recap = async (outcome: string) => {
    const f = mountFile({ update: async () => outcome, params: { tab: 'sessions' } });
    f.row.sessions = [session];
    f.press('addRecap');
    f.all().find((n) => n.props?.placeholder === 'recapPlaceholder').props.onChangeText('went well');
    await f.press('common:actions.save');
    return f;
  };
  const refused = await recap('refused');
  assert.equal(refused.all().find((n) => n.props?.placeholder === 'recapPlaceholder').props.value, 'went well');
  assert.ok(refused.says('notSavedKept'));
  const saved = await recap('saved');
  assert.equal(saved.all().find((n) => n.props?.placeholder === 'recapPlaceholder'), undefined);
  // Saved means nothing is left to lose: opening it again starts empty, and leaving wouldn't ask.
  saved.press('addRecap');
  assert.equal(saved.all().find((n) => n.props?.placeholder === 'recapPlaceholder').props.value, '');
});

test('Session recap: what\'s typed for one session stays when another is opened, and doesn\'t cross over', () => {
  const f = mountFile({ update: async () => 'saved', params: { tab: 'sessions' } });
  f.row.sessions = [
    { id: 's1', at: '2026-10-01T00:00:00Z', status: 'attended', staffId: 's1' },
    { id: 's2', at: '2026-10-02T00:00:00Z', status: 'attended', staffId: 's1' },
  ];
  const box = () => f.all().find((n) => n.props?.placeholder === 'recapPlaceholder').props;
  const addButtons = () => f.all().filter((n) => n.props?.title === 'addRecap');
  addButtons()[0].props.onPress();
  box().onChangeText('first one');
  addButtons()[0].props.onPress();
  assert.equal(box().value, '', 'the other session starts empty');
  addButtons()[0].props.onPress();
  assert.equal(box().value, 'first one', 'and the first is still there');
});

test('access log: a tab behind a lock card logs nothing; an open one says what was opened', () => {
  const shared = (tab: string, scopes: any, family?: any) => {
    const f = mountFile({ link: { scopes }, family, params: { tab } });
    f.view();
    return f.logged;
  };
  assert.deepEqual(shared('chat', { ...ALL_ON, chat: false }), []);
  assert.deepEqual(shared('chat', ALL_ON), ['viewed_chat']);
  assert.deepEqual(shared('tests', { ...ALL_ON, tests: false }), []);
  assert.deepEqual(shared('tests', ALL_ON), ['viewed_tests']);
  assert.deepEqual(shared('plan', { ...ALL_ON, plan: false }), []);
  assert.deepEqual(shared('messages', ALL_OFF), ['viewed_messages']);
  assert.deepEqual(shared('notes', ALL_ON), [], "the practice's own notes aren't the family's");
});

test('access log: Insights are logged only with all 7 scopes on and Insights not turned off', () => {
  const shared = (scopes: any, family?: any) => {
    const f = mountFile({ link: { scopes }, family, params: { tab: 'insights' } });
    f.view();
    return f.logged;
  };
  assert.deepEqual(shared(ALL_ON), ['viewed_insights']);
  for (const k of ['chat', 'plan', 'checkins', 'money', 'appointments', 'tests', 'meetings']) assert.deepEqual(shared({ ...ALL_ON, [k]: false }), [], k);
  assert.deepEqual(shared(ALL_ON, { insightsEnabled: false }), []);
});

test('access log: an SOS family (every scope off) sees "viewed your file", never that their chat or progress was read', () => {
  const f = mountFile({ link: { kind: 'crisis', scopes: ALL_OFF, expiresAt: '2099-01-01T00:00:00Z' } });
  f.view();
  assert.deepEqual(f.logged, ['viewed']);
  f.go('chat');
  f.go('tests');
  f.go('insights');
  assert.deepEqual(f.logged, ['viewed'], 'lock cards add nothing');
  f.go('messages');
  assert.deepEqual(f.logged, ['viewed', 'viewed_messages']);
});

test('access log: a scope turned on while the tab is open logs then', () => {
  const f = mountFile({ link: { scopes: { ...ALL_ON, chat: false } }, params: { tab: 'chat' } });
  f.view();
  assert.deepEqual(f.logged, []);
  f.row.c.link.scopes = ALL_ON;
  f.view();
  assert.deepEqual(f.logged, ['viewed_chat']);
});

test('SOS link: no Tasks or Sessions tab, and an old ?tab=tasks opens the overview', () => {
  const crisis = { kind: 'crisis', scopes: ALL_OFF, expiresAt: '2099-01-01T00:00:00Z' };
  assert.deepEqual([...mountFile({ link: crisis }).tabs().options], ['overview', 'chat', 'insights', 'journey', 'tests', 'plan', 'messages', 'notes']);
  for (const tab of ['tasks', 'sessions']) {
    const f = mountFile({ link: crisis, params: { tab } });
    assert.equal(f.tabs().value, 'overview', tab);
    assert.equal(f.all().find((n) => n.type === 'TaskList'), undefined);
    assert.equal(f.all().find((n) => n.type === 'DateTimeField'), undefined);
  }
  const ongoing = mountFile({ link: { scopes: ALL_ON } });
  assert.ok(ongoing.tabs().options.includes('tasks') && ongoing.tabs().options.includes('sessions'));
  ongoing.go('tasks');
  assert.ok(ongoing.all().find((n) => n.type === 'TaskList'));
});
