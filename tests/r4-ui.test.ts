// December 2 (round 4): what the before/after pictures of every screen showed after round 3's shared layout changes.
//  - A tag (Pill) that could shrink was squeezed narrower than its own word beside plain text in a row that couldn't
//    wrap: on Our boundaries (Easy view, iPhone SE) "communication" ran out of its tag and over "Proposed by Jordan",
//    and a conversation's "A la defensiva" broke onto two lines inside its tag.
//  - In a row that wraps, the trailing arrow or "Open" dropped to a line of its own.
//  - Older: Easy view's Home button covered the end of a screen's title on the web; a connect link broke inside its
//    code; the caseload's crisis card gave a family's name a letter a line on a narrow phone.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import { join } from 'node:path';
import ts from 'typescript';

const src = (p: string) => readFileSync(p, 'utf8');

test('a tag never shrinks for what is beside it: it is as wide as its words, up to its line', () => {
  const ui = src('src/components/ui.tsx');
  const pill = /\n  pill: \{([^}]*)\},/.exec(ui)?.[1] ?? '';
  assert.ok(pill.length > 0, 'the tag\'s style is still where this test reads it');
  // Shrinking is what squeezed it under its own word (a view may shrink to nothing: its words can't).
  assert.doesNotMatch(pill, /flexShrink|flex:\s*1/);
  // Never wider than its line, where its own words wrap.
  assert.match(pill, /maxWidth: '100%'/);
  assert.match(ui, /pillText: \{[^}]*flexShrink: 1 \}/);
});

/** Every screen and component, the practice's and the admin's too. */
const screens = (): string[] => {
  const out: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name);
      if (statSync(p).isDirectory()) walk(p);
      else if (p.endsWith('.tsx')) out.push(p);
    }
  };
  walk('app');
  walk('src/components');
  return out;
};

type Jsx = ts.JsxElement | ts.JsxSelfClosingElement;
const isJsx = (n: ts.Node): n is Jsx => ts.isJsxElement(n) || ts.isJsxSelfClosingElement(n);
const opening = (n: Jsx) => (ts.isJsxElement(n) ? n.openingElement : n);
const tag = (n: Jsx) => opening(n).tagName.getText();
const attrs = (n: Jsx) => opening(n).attributes.getText();
/** The elements a child of a row can turn out to be: itself, or what a `{cond ? <A /> : <B />}` holds. */
const elementsIn = (n: ts.Node): Jsx[] => {
  if (isJsx(n)) return [n];
  const out: Jsx[] = [];
  const visit = (x: ts.Node): void => {
    if (isJsx(x)) out.push(x);
    else ts.forEachChild(x, visit);
  };
  if (ts.isJsxExpression(n)) ts.forEachChild(n, visit);
  return out;
};
/** Words that take the room they need and no less: text or a button with no `flex: 1` of its own. */
const WORDS = new Set(['Small', 'Body', 'Text', 'Label', 'H1', 'H2', 'Button']);

test('no tag sits beside plain words in a row that cannot wrap (every screen)', () => {
  const found: string[] = [];
  let tags = 0;
  let rows = 0;
  for (const file of screens()) {
    const sf = ts.createSourceFile(file, src(file), ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
    const visit = (n: ts.Node) => {
      if (isJsx(n) && tag(n) === 'Pill') {
        tags++;
        // The element this tag is a child of.
        let p: ts.Node | undefined = n.parent;
        while (p && !ts.isJsxElement(p)) p = p.parent;
        if (p && ts.isJsxElement(p)) {
          const a = attrs(p);
          const row = tag(p) === 'Row' || /flexDirection:\s*'row'/.test(a);
          const wraps = /(^|\s)wrap(\s|$)/.test(a) || /flexWrap:\s*'wrap'/.test(a);
          if (row && !wraps) {
            rows++;
            for (const child of p.children) {
              for (const el of elementsIn(child)) {
                if (el === n || !WORDS.has(tag(el)) || /flex:\s*1\b/.test(attrs(el))) continue;
                found.push(`${file}:${sf.getLineAndCharacterOfPosition(n.getStart()).line + 1} (beside <${tag(el)}>)`);
              }
            }
          }
        }
      }
      ts.forEachChild(n, visit);
    };
    visit(sf);
  }
  assert.ok(tags > 120, `the check still reads the screens (${tags} tags seen)`);
  assert.ok(rows > 5, `and still finds rows that don't wrap (${rows})`);
  assert.deepEqual(found, [], 'use <Row wrap>: what does not fit beside the tag goes to the next line');
});

test('the rows the pictures showed: each wraps', () => {
  // Our boundaries: the category beside "Proposed by …" (the overlap), and the same shape elsewhere.
  assert.match(src('app/tools/boundaries.tsx'), /<Row wrap style=\{\{ justifyContent: 'space-between' \}\}>\s*<Pill text=\{t\(`categories\.\$\{b\.category\}`\)\}[^\n]*\n\s*<Small style=\{\{ flexShrink: 1 \}\}>\{t\('proposedBy'/);
  assert.match(src('app/tools/insights.tsx'), /<Row wrap style=\{\{ justifyContent: 'space-between' \}\}>\s*<TextCol>\s*<Small>\s*\{p\?\.name\} · \{t\(`channels\./);
  assert.match(src('app/tools/letters.tsx'), /<Row wrap style=\{\{ justifyContent: 'space-between' \}\}>\s*<Pill text=\{t\(`fb\.tone\./);
  assert.match(src('app/tools/pact.tsx'), /<Row wrap style=\{\{ justifyContent: 'space-between' \}\}>\s*<Pill text=\{t\(`words\.kinds\./);
  assert.match(src('app/tools/lesson/[key].tsx'), /<Row wrap style=\{\{ justifyContent: 'space-between' \}\}>\s*<Pill text=\{t\('program\.done'\)\}/);
  for (const file of ['app/tools/professional/[orgId].tsx', 'app/pro/family/[id].tsx']) {
    assert.match(src(file), /<Row wrap style=\{\{ justifyContent: 'space-between' \}\}>\s*<TextCol>\s*<Body style=\{\{ fontWeight: '700' \}\}>\{fmtWhen\(s\.at\)\}<\/Body>\s*<\/TextCol>\s*<Pill text=\{t\(`sessionStatus\./, file);
  }
  assert.match(src('src/components/care/Thread.tsx'), /<Row wrap style=\{\{ gap: 6, justifyContent: mine \? 'flex-end' : 'flex-start' \}\}>/);
  assert.match(src('src/components/pro/PlanCard.tsx'), /<Row wrap style=\{\{ justifyContent: 'space-between' \}\}>\s*<Label style=\{\{ flexShrink: 1 \}\}>\{t\('plan\.title'\)\}/);
  assert.match(src('src/components/pro/ProTests.tsx'), /<Row wrap style=\{\{ justifyContent: 'space-between' \}\}>\s*<Body style=\{\{ flexShrink: 1 \}\}>\{t\('kits\.kit'/);
});

test('a card whose words wrap keeps its arrow (or "Open") beside them, not on a line of its own', () => {
  const group = /<View style=\{\{ flex: 1, minWidth: 0, flexDirection: 'row', flexWrap: 'wrap', rowGap: 6, alignItems: 'center', gap: space\(3\) \}\}>/;
  // Our plan's Family members card: the card itself no longer wraps; the faces, the words and a "waiting" tag do.
  const plan = src('app/(tabs)/plan.tsx');
  assert.match(plan, /<Card style=\{\{ flexDirection: 'row', alignItems: 'center', gap: space\(3\), paddingVertical: space\(3\) \}\}>/);
  assert.match(plan, group);
  assert.match(plan, /\{pending \? <Pill text=\{th\('plan\.membersWaiting', \{ count: pending \}\)\} color=\{colors\.sunrise\} \/> : null\}\s*<\/View>\s*\{pending \? null : <Ionicons name="chevron-forward" size=\{18\} color=\{colors\.muted\} \/>\}\s*<\/Card>/);
  // A hub's card ("What's going on", Our plan's sections).
  const hub = src('src/components/hubs/HubParts.tsx');
  assert.match(hub, /<Card tint=\{tint\} style=\{\{ flexDirection: 'row', alignItems: 'center', gap: space\(3\) \}\}>/);
  assert.match(hub, group);
  assert.match(hub, /\{badge \? <Pill text=\{badge\} color=\{badgeColor \?\? colors\.sunrise\} \/> : null\}\s*<\/View>\s*<Text style=\{\[styles\.open, \{ color: textColor\(colors\.bridge\) \}\]\}>\{t\('open'\)\}<\/Text>\s*<\/Card>/);
});

test('pact signatures: a first name and "Signed" share a line where both fit', async () => {
  assert.match(src('app/tools/pact.tsx'), /<Row wrap key=\{p\.id\}>\s*<Avatar member=\{p\} size=\{28\} \/>[\s\S]{0,260}<TextCol min=\{64\}><Body>\{p\.name\}<\/Body><\/TextCol>/);
  // On an iPhone SE in Easy view (256 inside the card): the face, the name's room and a "Signed" tag (about 85 wide
  // at Easy view's size) fit one line; the usual room for words (138 there) did not leave it.
  const { textColumnBasis, EASY_SCALE } = await import('../src/lib/easyView');
  const gap = 12;
  assert.ok(28 + gap + textColumnBasis(64, EASY_SCALE) + gap + 85 <= 254);
  assert.ok(28 + gap + textColumnBasis(undefined, EASY_SCALE) + gap + 85 > 254);
});

test('a link, an email or a code breaks only after "/", "@" or ".", and is still the same text', async () => {
  const { unsplitParts } = await import('../src/lib/unsplit');
  assert.deepEqual(unsplitParts('https://familybridgeapp.com/connect/HARBOR24'), ['https://', 'familybridgeapp.', 'com/', 'connect/', 'HARBOR24']);
  assert.deepEqual(unsplitParts('marisol@alvarez.example.com'), ['marisol@', 'alvarez.', 'example.', 'com']);
  assert.deepEqual(unsplitParts('STAFF7Q2'), ['STAFF7Q2']);
  assert.deepEqual(unsplitParts(''), []);
  for (const text of ['https://familybridgeapp.com/connect/HARBOR24', 'a@b.co', '/x//y.', 'no breaks here', '.@/', 'trailing/']) assert.equal(unsplitParts(text).join(''), text);
  // Each part is kept whole on the web; copied, the text is one string (the parts sit inside one selectable Text).
  const ui = src('src/components/ui.tsx');
  assert.match(ui, /const NO_BREAK = Platform\.OS === 'web' \? \(\{ whiteSpace: 'nowrap' \} as object\) : null;/);
  assert.match(ui, /unsplitParts\(text\)\.map\(\(part, i\) => \(\s*<Text key=\{i\} style=\{NO_BREAK\}>/);
  assert.match(src('src/components/pro/ConnectFamilies.tsx'), /<Text selectable style=\{\{ color: colors\.bridgeDeep, fontWeight: '700' \}\}>\s*<Unsplit text=\{link\} \/>\s*<\/Text>/);
  assert.match(src('app/admin/index.tsx'), /<Body style=\{\{ fontWeight: '800' \}\}><Unsplit text=\{a\.email\} \/><\/Body>/);
});

test('Easy view on the web: a screen\'s title gives way to the Home button and takes a second line', () => {
  const layout = src('app/_layout.tsx');
  assert.match(layout, /\.\.\.\(easy && route\.name\.startsWith\('tools\/'\) \? \{ headerRight: \(\) => <EasyHomeButton \/> \} : \{\}\),\s*\.\.\.\(easy && route\.name\.startsWith\('tools\/'\) \? easyHeaderRoom : \{\}\),/);
  const room = /const easyHeaderRoom =\s*Platform\.OS === 'web'\s*\?([\s\S]*?)\n    : \{\};/.exec(layout)?.[1] ?? '';
  // The header's own title component (heading role, the screen's title style), with a second line.
  assert.match(room, /headerTitle: \(props: HeaderTitleProps\) => <HeaderTitle \{\.\.\.props\} numberOfLines=\{2\} \/>,/);
  assert.match(layout, /import \{ HeaderTitle, type HeaderTitleProps \} from 'expo-router\/react-navigation';/);
  // The title's box shrinks, and the button's box is as wide as the button (it was given a small button's room).
  assert.match(room, /headerTitleContainerStyle: \{ flexShrink: 1, marginEnd: 8 \}/);
  assert.match(room, /headerRightContainerStyle: \{ flexBasis: 'auto' \}/);
});

test('narrow phones: the caseload card and the admin\'s codes keep their words whole', () => {
  const card = src('src/components/care/CaseCard.tsx');
  assert.match(card, /<Row wrap style=\{\{ justifyContent: 'space-between', alignItems: 'flex-start' \}\}>\s*<TextCol>\s*<Text style=\{styles\.name\}>\{row\.c\.family\.familyName\}<\/Text>/);
  assert.match(card, /<View style=\{\{ alignItems: 'flex-end', gap: 4, maxWidth: '100%' \}\}>/);
  assert.match(card, /<Row style=\{\{ gap: 6, flexShrink: 1 \}\}>[\s\S]{0,220}<Small style=\{\{ flexShrink: 1 \}\}>\{row\.nextSession \?/);
  const practice = src('app/admin/practice/[id].tsx');
  assert.equal(practice.match(/<View style=\{\{ flexShrink: 1, maxWidth: '100%' \}\}>\s*<Label>\{t\('(connectCode|staffCode)'\)\}<\/Label>/g)?.length, 2);
});

test('a stat tile\'s label wraps inside the tile, and Money\'s two buttons stack where they have no room', () => {
  // The label gives way beside its icon and wraps. (One word wider than the tile, "CHRISTOPHER'S" in Easy view, still
  // pokes out of it: a tile can't know its words' width.)
  assert.match(src('src/components/ui.tsx'), /<Label style=\{\{ flexShrink: 1 \}\}>\{label\}<\/Label>/);
  // "Reglas del dinero" was three words on three lines beside "Nueva solicitud" (iPhone SE, Easy view): `flex: 1`
  // alone never wraps (it asks for no room), so each asks for 150: two fit a 375-wide phone and stack on a 320 one.
  assert.ok(150 * 2 + 12 > 320 - 32 && 150 * 2 + 12 <= 375 - 32);
  const money = src('app/tools/finances.tsx');
  assert.match(money, /<Button title=\{t\('newRequest'\)\} icon="add" onPress=\{openSheet\} style=\{\{ flex: 1, minWidth: 150 \}\} \/>/);
  assert.match(money, /<Button title=\{t\('moneyRules'\)\} icon="options" kind="secondary" onPress=\{openRules\} style=\{\{ flex: 1, minWidth: 150 \}\} \/>/);
});

test('Spanish text the server sends: a practice is "consulta" there too', () => {
  // The app's own words changed in round 3; pushes and emails still said "práctica". The plan's name stays
  // (Solo, Práctica y Organización), and so does practising (the rehearsal's "Pausemos la práctica").
  const planName = /\(Solo, Práctica y Organización\)/g;
  for (const file of ['supabase/functions/notify/index.ts', 'supabase/functions/_shared/plus.ts', 'supabase/functions/pro-digest/index.ts', 'supabase/functions/pro-monthly/index.ts']) {
    assert.doesNotMatch(src(file).replace(planName, ''), /pr[aá]cticas?\b/i, file);
  }
  assert.match(src('supabase/functions/notify/index.ts'), /'Abre FamilyBridge para conectarte con su consulta\.'/);
  assert.match(src('supabase/functions/notify/index.ts'), /\['Tu consulta está completa',/);
  assert.match(src('supabase/functions/_shared/plus.ts'), /planes de pago para consultas \(Solo, Práctica y Organización\)/);
  assert.match(src('supabase/functions/pro-digest/index.ts'), /estas familias en tu consulta\./);
  assert.match(src('supabase/functions/pro-monthly/index.ts'), /tu consulta se vio/);
});
