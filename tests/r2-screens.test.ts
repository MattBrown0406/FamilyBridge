// 7.0 round-2 audit (screens): the first-run plan in Easy view, copy that names 7.0's setup and tabs, the signed release's
// wording version, and the talk_tab and whats_going_on switches.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { loadModule } from './helpers/module';

const read = (l: string, ns: string) => JSON.parse(readFileSync(`src/locales/${l}/${ns}.json`, 'utf8'));
const strings = (o: any, path = ''): [string, string][] => Object.entries(o).flatMap(([k, v]) => (v && typeof v === 'object' ? strings(v, `${path}${k}.`) : typeof v === 'string' ? [[`${path}${k}`, v] as [string, string]] : []));

test('Easy Home shows the words and plan from setup (and the way to send their own words to the Coach)', () => {
  const home = readFileSync('src/components/EasyHome.tsx', 'utf8');
  assert.match(home, /import \{ FirstRunCard \} from '@\/components\/today\/FirstRunCard';/);
  assert.ok(home.indexOf('<FirstRunCard />') > 0 && home.indexOf('<FirstRunCard />') < home.indexOf('<InviteNextCard />'));
  assert.match(readFileSync('src/components/today/FirstRunCard.tsx', 'utf8'), /title=\{t\('plan\.ask'\)\} onPress=\{ask\}/);
});

test('no copy sends people to setup choices or tabs 7.0 no longer has (English and Spanish)', () => {
  const stale = [/Start our family/, /Crear nuestra familia/, /\bAI Coach tab\b/, /pestaña AI Coach/, /\bGo to Tools\b/, /\(Tools,/, /Ve a Recursos/, /\(Herramientas,/, /in the AI Coach\)/, /en el AI Coach\)/];
  for (const l of ['en', 'es']) {
    for (const f of readdirSync(`src/locales/${l}`)) {
      const ns = f.replace(/\.json$/, '');
      for (const [k, v] of strings(read(l, ns))) {
        // The auth key for the pre-7.0 choice is unused; the signed release's version 1 wording is kept on record.
        if ((ns === 'auth' && k === 'onboarding.createTitle') || (ns === 'careTeam' && k.startsWith('releaseVersions.'))) continue;
        for (const re of stale) assert.doesNotMatch(v, re, `${l}/${ns}:${k}`);
      }
    }
  }
  const pro = read('en', 'pro');
  assert.match(pro.connectShare, /pick what's happening, then tap "Have a code from a professional\?"/);
  assert.match(pro.connectFamilies.message, /Go to Life, then Our Professionals/);
  assert.match(read('es', 'pro').connectFamilies.message, /Ve a Día a día, luego a Nuestros profesionales/);
  assert.match(read('en', 'auth').onboarding.invalidCode, /"Have a code from a professional\?"/);
  assert.match(read('en', 'talk').plan.after, /from Talk/);
  // The setup screen still has that choice, in both languages.
  assert.equal(read('en', 'firstRun').haveCode !== undefined, true);
  assert.equal(read('en', 'auth').onboarding.haveCode, 'Have a code from a professional?');
  assert.equal(read('es', 'auth').onboarding.haveCode, '¿Tienes un código de un profesional?');
});

test('the signed release: its new wording is version 2, and version 1\'s is kept on record (English and Spanish)', () => {
  assert.match(readFileSync('src/lib/chatRelease.ts', 'utf8'), /export const RELEASE_FORM_VERSION = 2;/);
  for (const [l, now, then] of [['en', '(Life, Our Professionals, {{practice}})', '(Tools, Our Professionals, {{practice}})'], ['es', '(Día a día, Nuestros profesionales, {{practice}})', '(Herramientas, Nuestros profesionales, {{practice}})']]) {
    const c = read(l, 'careTeam');
    const r = c.release;
    assert.ok(r.p6.includes(now), `${l} p6`);
    assert.ok(c.releaseVersions.v1.p6.includes(then), `${l} v1 p6`);
    assert.equal(r.p6.replace(now, then), c.releaseVersions.v1.p6, `${l}: only where it is taken back changed`);
  }
  // The version goes with every answer (the server keeps it: form_version).
  assert.match(readFileSync('src/store/useCare.ts', 'utf8'), /p_version: RELEASE_FORM_VERSION/);
});

test('switches: talk_tab off hides Talk and gives the AI Coach its tab back; whats_going_on off hides its cards', () => {
  const layout = readFileSync('app/(tabs)/_layout.tsx', 'utf8');
  assert.match(layout, /const talkOn = useFeature\('talk_tab'\);/);
  assert.match(layout, /name="talk" options=\{\{[^}]*\.\.\.\(talkOn \? shown\('talk'\) : NO_TAB_BUTTON\)/);
  assert.match(layout, /name="coach" options=\{\{[^}]*\.\.\.\(talkOn \|\| easy \? shown\('coach'\) : \{\}\)/);
  const el = (type: any, props: any) => ({ type, props });
  const card = (on: boolean) => loadModule('src/components/hubs/WhatsGoingOnCard.tsx', {
    'react-i18next': { useTranslation: () => ({ t: (k: string) => k }) }, 'react/jsx-runtime': { jsx: el, jsxs: el, Fragment: 'F' },
    '@/components/hubs/HubParts': { HubCard: 'HubCard' }, '@/data/tools': { isFamilyHelper: () => true },
    '@/lib/featureSwitches': { useFeature: (k: string) => (k === 'whats_going_on' ? on : true) },
    '@/lib/shifts': { familyShifts: () => ({ trajectory: 'unknown' }) },
    '@/store/FamilyStore': { useFamily: () => ({ state: {}, me: { role: 'parent' } }) }, '@/theme': { colors: {} },
  }).WhatsGoingOnCard();
  assert.equal(card(false), null);
  assert.equal(card(true).type, 'HubCard');
  // Every switch in the admin list does something somewhere in the app.
  const sw = readFileSync('src/lib/featureSwitches.ts', 'utf8');
  const keys = [...sw.slice(sw.indexOf('SWITCH_DEFAULTS = {'), sw.indexOf('} as const')).matchAll(/^  ([a-z_]+): (?:true|false),/gm)].map((m) => m[1]);
  assert.ok(keys.includes('talk_tab') && keys.includes('whats_going_on'));
  const walk = (d: string): string[] => readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(`${d}/${e.name}`) : /\.tsx?$/.test(e.name) ? [`${d}/${e.name}`] : []));
  const code = [...walk('app'), ...walk('src')].filter((f) => !f.endsWith('featureSwitches.ts') && !f.endsWith('switchesAdmin.ts')).map((f) => readFileSync(f, 'utf8')).join('\n');
  for (const k of keys.filter((x) => !['crisis_help', 'help_tab'].includes(x))) assert.match(code, new RegExp(`(?:useFeature|featureOn)\\('${k}'\\)`), k);
});
