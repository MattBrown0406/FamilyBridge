// Round 3 (gaps): a family's file has 13 tabs in one sideways row. On a computer the row had no scrollbar and a mouse
// can't swipe it, so Tasks, Messages, Notes and Sessions couldn't be reached; and a file opened from Messages started
// on a tab that was out of sight, on a phone too. With a mouse the tabs wrap onto more lines; in a row the chosen tab
// is scrolled into view when the row first shows and when the choice changes.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { loadModule } from './helpers/module';
import { miniReact, nodes } from './helpers/miniReact';
import { revealOffset } from '../src/lib/revealTab';

test('revealOffset: nothing moves for a tab in view; otherwise the nearest offset that shows it whole', () => {
  // A 343-point row (a 375-point phone), scrolled to 0.
  assert.equal(revealOffset({ x: 0, width: 90 }, 0, 343), null);
  assert.equal(revealOffset({ x: 250, width: 93 }, 0, 343), null, 'just fits');
  assert.equal(revealOffset({ x: 300, width: 90 }, 0, 343), 63, 'cut off on the right: its end, plus room, at the row\'s end');
  assert.equal(revealOffset({ x: 900, width: 100 }, 0, 343), 673);
  // Scrolled to 673: a tab back on the left comes in from its start, with room before it.
  assert.equal(revealOffset({ x: 300, width: 90 }, 673, 343), 284);
  assert.equal(revealOffset({ x: 0, width: 90 }, 673, 343), 0, 'never before the start');
  assert.equal(revealOffset({ x: 660, width: 90 }, 673, 343), 644, 'half in view on the left');
  // A tab wider than the row shows from its start.
  assert.equal(revealOffset({ x: 400, width: 500 }, 0, 343), 384);
  // The last tab: never past the row's end (iOS would leave a blank strip there).
  assert.equal(revealOffset({ x: 900, width: 100 }, 0, 343, undefined, 1000), 657, 'stops at content width minus the row');
  assert.equal(revealOffset({ x: 300, width: 90 }, 0, 343, undefined, 1000), 63, 'a middle tab is unaffected');
  assert.equal(revealOffset({ x: 100, width: 90 }, 0, 150, undefined, 190), 40, 'short content: never past its end');
  // Not measured yet: nothing to do.
  assert.equal(revealOffset({ x: 400, width: 90 }, 0, 0), null);
  assert.equal(revealOffset({ x: 400, width: 0 }, 0, 343), null);
});

const TABS = ['overview', 'chat', 'tasks', 'messages', 'notes'] as const;
const X = { overview: 0, chat: 110, tasks: 220, messages: 330, notes: 460 };
function segmented(os: string, win?: any) {
  const m = miniReact();
  const { Segmented } = loadModule('src/components/care/Segmented.tsx', {
    react: m.react, 'react/jsx-runtime': { jsx: m.jsx, jsxs: m.jsx },
    'react-native': { Platform: { OS: os }, ScrollView: 'ScrollView', StyleSheet: { create: (s: any) => s }, Text: 'Text', View: 'View' },
    '@/theme': { colors: {}, radius: {} }, '@/components/ChoicePressable': { ChoicePressable: 'Tab' },
  }, { window: win });
  let value: string = 'messages';
  const render = () => m.render(() => Segmented({ options: TABS, value, onChange: (v: string) => { value = v; }, labels: Object.fromEntries(TABS.map((t) => [t, t])) }));
  return { render, choose: (v: string) => { value = v; } };
}
/** Lays the row out as a phone would: the row's own width, then each tab's place in it. */
function layOut(tree: any, scrolls: unknown[]) {
  const row = nodes(tree).find((n: any) => n.type === 'ScrollView');
  row.props.ref.current = { scrollTo: (to: unknown) => scrolls.push(to) };
  row.props.onLayout({ nativeEvent: { layout: { width: 343 } } });
  for (const tab of nodes(tree).filter((n: any) => n.type === 'Tab')) tab.props.onLayout({ nativeEvent: { layout: { x: X[tab.key as keyof typeof X], width: 100 } } });
  return row;
}

test('a phone: the row opens on the chosen tab (no slide), and follows the choice (with one)', () => {
  const s = segmented('ios');
  const scrolls: any[] = [];
  const first = s.render();
  assert.equal(nodes(first).find((n: any) => n.type === 'ScrollView').props.role, 'tablist');
  layOut(first, scrolls);
  // Messages (330–430) is cut off by a 343-point row: brought in whole, at once. It is the last tab measured so far, so the row
  // stops at its own end (430 − 343), not 16 points past it.
  assert.deepEqual(scrolls, [{ x: 87, animated: false }]);
  // Laid out again (a badge's count changed): the row stays where the person left it.
  layOut(s.render(), scrolls);
  assert.equal(scrolls.length, 1);
  // Another tab chosen (by a tap, or a notification opening a tab): the row slides to it.
  s.choose('notes');
  layOut(s.render(), scrolls);
  assert.deepEqual(scrolls[1], { x: 217, animated: true });
  s.choose('overview');
  s.render();
  assert.deepEqual(scrolls[2], { x: 0, animated: true });
  assert.equal(scrolls.length, 3);
});

test('a phone: a tab already in view moves nothing, and the row keeps up with a swipe', () => {
  const s = segmented('ios');
  const scrolls: any[] = [];
  s.choose('chat');
  const row = layOut(s.render(), scrolls);
  assert.deepEqual(scrolls, []);
  // Swiped to the end by hand, then Overview is chosen from elsewhere: the row comes back to it.
  row.props.onScroll({ nativeEvent: { contentOffset: { x: 217 } } });
  s.choose('overview');
  s.render();
  assert.deepEqual(scrolls, [{ x: 0, animated: true }]);
});

test('a computer (a mouse): the tabs wrap onto more lines, every one in reach; a phone\'s browser keeps the row', () => {
  const media = (fine: boolean) => ({ matchMedia: (q: string) => ({ matches: q === '(pointer: fine)' && fine, addEventListener() {}, removeEventListener() {} }) });
  const desk = nodes(segmented('web', media(true)).render());
  assert.equal(desk.find((n: any) => n.type === 'ScrollView'), undefined, 'no sideways row');
  const list = desk.find((n: any) => n.props?.role === 'tablist');
  assert.equal(list.type, 'View');
  assert.ok(list.props.style.some((x: any) => x?.flexWrap === 'wrap'));
  assert.equal(desk.filter((n: any) => n.type === 'Tab').length, TABS.length);
  assert.equal(desk.find((n: any) => n.type === 'Tab' && n.key === 'messages').props['aria-selected'], true);

  const phoneWeb = nodes(segmented('web', media(false)).render());
  assert.ok(phoneWeb.find((n: any) => n.type === 'ScrollView'), 'a touch screen swipes the row');
});
