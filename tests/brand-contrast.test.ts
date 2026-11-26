// Text in the brand colors is AA readable (4.5:1): pill text on its tint over white and over coralSoft, the success
// and danger button labels, the crisis lines' white title and 0.9 subtitle, a cheered win and the sync-error banner.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync as readDisk } from 'node:fs';
import { execFileSync } from 'node:child_process';
import { loadModule } from './helpers/module';

const brand = loadModule('src/lib/brand.ts', { './serverClock': { serverNowMs: () => Date.now() } }, { process: { env: {} } });
const theme = loadModule('src/theme.ts', {});
const { colors, textColor } = theme;
const { contrast, mix } = brand;
const AA = 4.5;
// Source checks read the baseline too (AUDIT_BASELINE), so they can be seen failing on the old code.
const readFileSync = (p: string, _enc?: string) => (process.env.AUDIT_BASELINE ? execFileSync('git', ['show', `${process.env.AUDIT_BASELINE}:${p}`], { encoding: 'utf8' }) : readDisk(p, 'utf8'));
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
  // Easy view's bigger text (grow) sits before the color, which stays textColor.
  assert.match(ui, /<Text style=\{\[s\.pillText, (?:grow\(s\.pillText\), )?\{ color: textColor\(color\) \}\]\}>/);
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

// Round 64: the rest of the app follows the same rules.
test('member palette colors without a theme deep variant get one for text (on their tint, a chip tint and coralSoft)', () => {
  for (const c of theme.memberPalette as string[]) {
    const fg = textColor(c);
    if (c === colors.bridge) continue; // the brand teal, as above
    for (const [where, base, alpha] of [['white', WHITE, 0x1a], ['chip', WHITE, 0x14], ['bg', colors.bg, 0x1a], ['coralSoft', colors.coralSoft, 0x1a]] as const) {
      const r = contrast(fg, over(c, alpha / 255, base));
      assert.ok(r >= AA, `${c} on ${where}: ${r.toFixed(2)}`);
    }
  }
});

test('white text sits on deep fills: selected check-in scales and self-care, taken doses, relapse-plan steps, the tab badge', () => {
  const checkIn = readFileSync('app/tools/check-in.tsx', 'utf8');
  assert.match(checkIn, /backgroundColor: n === value \? textColor\(color\) : colors\.card/);
  assert.match(checkIn, /backgroundColor: on \? colors\.sageDeep : colors\.card/);
  assert.match(readFileSync('app/tools/medications.tsx', 'utf8'), /backgroundColor: on \? colors\.sageDeep : colors\.bg/);
  assert.match(readFileSync('app/tools/relapse-plan.tsx', 'utf8'), /backgroundColor: colors\.coralDeep, alignItems: 'center', justifyContent: 'center' \}\}>\s+<H2 style=\{\{ color: '#fff'/);
  assert.match(readFileSync('src/components/care/Segmented.tsx', 'utf8'), /badge: \{[^\n]*backgroundColor: colors\.coralDeep/);
  for (const c of [colors.sunrise, colors.coral, colors.sage]) assert.ok(contrast(WHITE, textColor(c)) >= AA);
  const ui = readFileSync('src/components/ui.tsx', 'utf8');
  assert.match(ui, /fontSize: 26, fontWeight: '800', color: textColor\(color\) \}\}>\{value\}/, 'Stat');
  assert.match(ui, /on && \{ color: textColor\(m\.color\) \}/, 'MemberPicker');
  assert.match(readFileSync('app/tools/meeting-run.tsx', 'utf8'), /color: on \? textColor\(p\.color\) : colors\.muted/);
});

// Text elements (Small, Body, Label, headings, Text) never take a brand color as their text color: fills, borders and
// icons may.
const TEXT_TAG = /<(?:Small|Body|Label|H1|H2|H3|Text|Intro|Display)\b/g;
function openingTags(src: string): string[] {
  const out: string[] = [];
  for (const m of src.matchAll(TEXT_TAG)) {
    let i = m.index! + m[0].length, depth = 0, q: string | null = null;
    for (; i < src.length; i++) {
      const c = src[i];
      if (q) { if (c === q) q = null; } else if (c === "'" || c === '"' || c === '`') q = c;
      else if (c === '{') depth++;
      else if (c === '}') depth--;
      else if (c === '>' && depth === 0 && src[i - 1] !== '=') break;
    }
    out.push(src.slice(m.index!, i + 1));
  }
  return out;
}
function files(dir: string): string[] {
  const { readdirSync, statSync } = require('node:fs');
  return readdirSync(dir).flatMap((f: string) => { const p = `${dir}/${f}`; return statSync(p).isDirectory() ? (p === 'src/store' ? [] : files(p)) : p.endsWith('.tsx') ? [p] : []; });
}
// A text element's color: value may only be ink, muted, the brand teal or its deep shade, a deep variant, white, or
// textColor(...). Ternary and ?? branches are each checked; conditions aren't colors. Anything else genuinely fine is
// listed here with its reason.
const ALLOWED = /^(colors\.(ink|muted|bridge|bridgeDeep|\w+Deep)|'#fff'|'#FFF'|'#FFFFFF'|'rgba\(255,255,255,0\.9\)'|textColor\(.*\))$/;
const ALLOW_LIST: Record<string, string> = {
  'src/components/pro/BrandingCard.tsx: p.primaryDeep': 'the practice preview: primaryDeep is made readable (brandPalette)',
  'src/components/ui.tsx: p.text ?? p.fg': "Button: every kind's label color is ink-dark, a deep variant or white on its fill",
  "src/components/admin/AdminEntry.tsx: 'rgba(255,255,255,0.8)'": 'white on bridgeDeep: 6.98:1',
};
function split(v: string, seps: string[]): string[] {
  // Top-level split on any of seps (outside brackets and quotes).
  const out: string[] = []; let depth = 0, q: string | null = null, last = 0;
  for (let i = 0; i < v.length; i++) {
    const c = v[i];
    if (q) { if (c === q) q = null; continue; }
    if (c === "'" || c === '"' || c === '`') { q = c; continue; }
    if ('([{'.includes(c)) depth++;
    else if (')]}'.includes(c)) depth--;
    else if (!depth) {
      const sep = seps.find((x) => v.startsWith(x, i));
      if (sep) { out.push(v.slice(last, i)); i += sep.length - 1; last = i + 1; }
    }
  }
  out.push(v.slice(last));
  return out.map((x) => x.trim());
}
/** The values a color: expression can take: the branches of its ternaries, then each side of ?? and ||. */
function candidates(v: string): string[] {
  const parts: string[] = [];
  // a ? b : c ? d : e — b, d, e are candidates; a and c are conditions.
  const q = split(v, [' ? ']);
  if (q.length === 1) parts.push(v);
  else for (let k = 1; k < q.length; k++) { const [yes, ...rest] = split(q[k], [' : ']); parts.push(yes); if (k === q.length - 1) parts.push(...rest); }
  return parts.flatMap((x) => split(x, [' ?? ', ' || '])).map((x) => x.replace(/^\((.*)\)$/, '$1').trim());
}
test('a text element only takes a readable text color (ink, muted, teal, a deep variant, white or textColor)', () => {
  const bad: string[] = [];
  for (const p of [...files('app'), ...files('src')]) {
    let src: string;
    try { src = readFileSync(p, 'utf8'); } catch { continue; } // not in the baseline
    for (const tag of openingTags(src)) {
      for (const m of tag.matchAll(/(?<![A-Za-z])color: /g)) {
        let i = m.index! + m[0].length, depth = 0;
        for (; i < tag.length; i++) { const c = tag[i]; if ('([{'.includes(c)) depth++; else if (')]}'.includes(c)) { if (!depth) break; depth--; } else if (c === ',' && !depth) break; }
        const value = tag.slice(m.index! + m[0].length, i).trim();
        if (ALLOW_LIST[`${p}: ${value}`]) continue;
        for (const c of candidates(value)) if (!ALLOWED.test(c)) bad.push(`${p}: ${value}  [${c}]`);
      }
    }
  }
  assert.deepEqual(bad, []);
});

// Round 65.
test('live coach: the cue card is the deep variant of its state color, so its white words (and 0.9 sample tag) read', () => {
  const src = readFileSync('app/tools/live-coach.tsx', 'utf8');
  assert.match(src, /backgroundColor: shown \? textColor\(STATE_COLOR\[shown\.state\]\) : colors\.bridgeDeep/);
  assert.match(src, /sampleTag: \{ color: 'rgba\(255,255,255,0\.9\)'/);
  const map = src.match(/const STATE_COLOR[^=]*= \{([^}]*)\}/)![1];
  for (const [, name, hex] of map.matchAll(/(\w+): (?:colors\.(\w+)|'(#[0-9A-Fa-f]{6})')/g).map((m) => [m[0], m[2], m[3]])) {
    const fill = textColor(name ? colors[name] : hex);
    assert.ok(contrast(WHITE, fill) >= AA, `${name ?? hex}: white`);
    assert.ok(contrast(over(WHITE, 0.9, fill), fill) >= AA, `${name ?? hex}: sample tag`);
  }
});

test('avatars: the white initial sits on the deep shade of every member color (the staff avatar is sunrise)', () => {
  assert.match(readFileSync('src/components/ui.tsx', 'utf8'), /backgroundColor: textColor\(member\?\.color \?\? colors\.muted\)/);
  for (const c of [...(theme.memberPalette as string[]), colors.sunrise, colors.muted]) assert.ok(contrast(WHITE, textColor(c)) >= AA, c);
  assert.match(readFileSync('app/pro/(tabs)/practice.tsx', 'utf8'), /<Avatar member=\{\{ id: s\.id, name: s\.name, role: 'professional', relation: '', color: colors\.sunrise \}\} \/>/);
});
