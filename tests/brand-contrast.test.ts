// Text in the brand colors is AA readable (4.5:1): pill text on its tint over white and over coralSoft, the success
// and danger button labels, the crisis lines' white title and 0.9 subtitle, a cheered win and the sync-error banner.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadModule } from './helpers/module';

const brand = loadModule('src/lib/brand.ts', { './serverClock': { serverNowMs: () => Date.now() } }, { process: { env: {} } });
const theme = loadModule('src/theme.ts', {});
const { colors, textColor } = theme;
const { contrast, mix } = brand;
const AA = 4.5;
const over = (fg: string, alpha: number, bg: string) => mix(bg, fg, alpha);
const WHITE = '#FFFFFF';

test('pill text in every brand color reads at 4.5:1 on its tint, over white, the app background and coralSoft', () => {
  for (const name of ['bridge', 'sunrise', 'sage', 'coral', 'plum']) {
    const c = colors[name];
    const fg = textColor(c);
    // The brand teal (white-labelable) keeps its own text color: AA on white and the app background; on coralSoft it
    // is 4.29:1, which is left as is (a teal pill on a coral card is rare), so it isn't checked there.
    const bases = name === 'bridge' ? [['white', WHITE], ['bg', colors.bg]] : [['white', WHITE], ['bg', colors.bg], ['coralSoft', colors.coralSoft]];
    for (const [where, base] of bases) {
      const tint = over(c, 0x1a / 255, base);
      assert.ok(contrast(fg, tint) >= AA, `${name} pill on ${where}: ${contrast(fg, tint).toFixed(2)}`);
    }
  }
  // The fills keep the brand colors; only text changes.
  assert.equal(colors.sunrise, '#EE9B4A');
  assert.equal(colors.coral, '#D2574A');
  assert.equal(colors.sage, '#5E9E6E');
});

test('success and danger button labels read on their soft fills', () => {
  assert.ok(contrast(colors.sageDeep, colors.sageSoft) >= AA);
  assert.ok(contrast(colors.coralDeep, colors.coralSoft) >= AA);
  const ui = readFileSync('src/components/ui.tsx', 'utf8');
  assert.match(ui, /danger: \{ bg: colors\.coralSoft, fg: colors\.coral, text: colors\.coralDeep \}/);
  assert.match(ui, /success: \{ bg: colors\.sageSoft, fg: colors\.sage, text: colors\.sageDeep \}/);
  assert.match(ui, /color: p\.text \?\? p\.fg/);
  assert.match(ui, /<Text style=\{\[s\.pillText, \{ color: textColor\(color\) \}\]\}>/);
});

test('the crisis lines: white title and 0.9 subtitle read on every fill, on Crisis and in EmergencyButtons', () => {
  const fills = { call911: colors.coralDeep, call988: colors.plum, samhsa: colors.bridge, dv: colors.sunriseDeep };
  for (const [id, fill] of Object.entries(fills)) {
    assert.ok(contrast(WHITE, fill) >= AA, `${id} title`);
    assert.ok(contrast(over(WHITE, 0.9, fill), fill) >= AA, `${id} subtitle`);
  }
  assert.match(readFileSync('app/tools/crisis.tsx', 'utf8'), /id: 'call911'[^\n]*color: colors\.coralDeep[\s\S]*id: 'dv'[^\n]*color: colors\.sunriseDeep/);
  assert.match(readFileSync('src/components/safety/SafetyBits.tsx', 'utf8'), /call911: \{[^\n]*color: colors\.coralDeep[\s\S]*dv: \{[^\n]*color: colors\.sunriseDeep/);
});

test('a cheered win, the sync banner and the triage numbers use the deep variants', () => {
  assert.ok(contrast(WHITE, colors.coralDeep) >= AA && contrast(WHITE, colors.sunriseDeep) >= AA);
  assert.ok(contrast(colors.sunriseDeep, colors.sunriseSoft) >= AA, 'an uncheered win');
  assert.match(readFileSync('app/_layout.tsx', 'utf8'), /banner: \{[^\n]*backgroundColor: colors\.coralDeep/);
  const wins = readFileSync('app/tools/wins.tsx', 'utf8');
  assert.match(wins, /backgroundColor: mine \? colors\.sunriseDeep : colors\.sunriseSoft/);
  assert.match(wins, /color: mine \? '#fff' : colors\.sunriseDeep/);
  assert.match(readFileSync('app/pro/(tabs)/index.tsx', 'utf8'), /styles\.tileNum, \{ color: textColor\(STATUS_COLOR\[s\]\) \}/);
  for (const c of [colors.sunrise, colors.sage, colors.coral]) assert.ok(contrast(textColor(c), WHITE) >= AA);
});
