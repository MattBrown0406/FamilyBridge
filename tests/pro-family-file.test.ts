// The practice's family file: refused saves keep what was typed, the access log says only what was really opened, and
// a 24-hour SOS link gets no ongoing-care tools the family has no screen for.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mountFile } from './helpers/familyFile';

const later = () => { let resolve!: (v: any) => void; const promise = new Promise((r) => { resolve = r; }); return { promise, resolve }; };

test('Tasks: a refused task puts the title back and says so', async () => {
  const save = later();
  const f = mountFile({ update: () => save.promise, params: { tab: 'tasks' } });
  f.all().find((n) => n.props?.label === 'newTask').props.onChangeText('Call the program');
  const adding = f.press('assign');
  assert.equal(f.all().find((n) => n.props?.label === 'newTask').props.value, '');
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
});
