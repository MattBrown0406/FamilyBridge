// Proof for money requests (November 27): the kind of help first, the bill before (for bills), a receipt after
// (a live camera photo for in-person purchases; a screenshot or file is fine for a bill), the AI's check of each, the
// lock on new requests and who may lift it, and the demo family's money requests. The database's side is in
// tests/money-proof-sql.test.ts (run against a local Postgres).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { loadModule } from './helpers/module';
import { miniReact, nodes, texts } from './helpers/miniReact';
import * as dayKeys from '../src/lib/dayKeys';

type Row = Record<string, any>;
const shared = loadModule('supabase/functions/_shared/moneyTypes.ts', {});
const check = loadModule('supabase/functions/_shared/moneyCheck.ts', { './moneyTypes.ts': shared });
const mt = loadModule('src/lib/moneyTypes.ts', {});
const json = (p: string) => JSON.parse(readFileSync(p, 'utf8'));

/** The app's English wording, as i18next would show it (namespaces, nested keys, {{values}}). */
function translator(defaultNs: string, lang = 'en') {
  const files: Record<string, Row> = {};
  const ns = (n: string) => (files[n] ??= json(`src/locales/${lang}/${n}.json`));
  return (key: string, o: Row = {}) => {
    const [n, k] = key.includes(':') ? key.split(':') : [defaultNs, key];
    const v = k.split('.').reduce((a: any, p) => a?.[p], ns(n));
    if (typeof v !== 'string') return key;
    return v.replace(/\{\{(\w+)\}\}/g, (_m: string, x: string) => String(o[x] ?? ''));
  };
}

const req = (over: Row = {}): Row => ({ id: 'r1', requesterId: 'jo', amount: 60, purpose: 'Gas', category: 'fuel', payTo: 'vendor', status: 'approved', votes: {}, receiptConfirmed: false, createdAt: '2026-11-20T10:00:00Z', decidedAt: '2026-11-20T12:00:00Z', receiptOwed: true, ...over });

/* ---------- The kinds and what each takes ---------- */

test('one list of kinds: bills need proof before; only bills may send a screenshot or file as the receipt', () => {
  assert.deepEqual([...shared.MONEY_TYPES], ['utility', 'rent', 'phone', 'medical', 'legal', 'fuel', 'food', 'transport', 'other']);
  const bills = shared.MONEY_TYPES.filter((c: string) => shared.needsBillProof(c));
  assert.deepEqual(bills, ['utility', 'rent', 'phone', 'medical', 'legal']);
  assert.deepEqual(shared.MONEY_TYPES.filter((c: string) => shared.receiptScreenshotOk(c)), bills, 'Matt: a bill paid from the phone may send a screenshot');
  // Every kind the app stored before is still a kind (nothing stored needs to change).
  for (const old of ['rent', 'transport', 'phone', 'food', 'medical', 'legal', 'other']) assert.ok(shared.MONEY_TYPES.includes(old), old);
  assert.equal(shared.moneyType('casino'), 'other');
  // Each kind has a label in English and Spanish.
  for (const l of ['en', 'es']) for (const c of shared.MONEY_TYPES) assert.ok(json(`src/locales/${l}/finances.json`).categories[c], `${l} ${c}`);
});

test('the database mirrors the one list (money_bill_proof, money_receipt_screenshot_ok, the category check)', () => {
  const sql = readFileSync('supabase/migrations/20261127000000_money_proof.sql', 'utf8');
  const list = (fn: string) => sql.match(new RegExp(`function public\\.${fn}\\(p_category text\\)[\\s\\S]*?in \\(([^)]*)\\)`))![1].match(/'(\w+)'/g)!.map((x) => x.slice(1, -1));
  const bills = shared.MONEY_TYPES.filter((c: string) => shared.needsBillProof(c));
  const shots = shared.MONEY_TYPES.filter((c: string) => shared.receiptScreenshotOk(c));
  assert.deepEqual(list('money_bill_proof'), bills);
  assert.deepEqual(list('money_receipt_screenshot_ok'), shots);
  const constraint = sql.match(/finance_requests_category_check\s+check \(category in \(([^)]*)\)\)/)![1].match(/'(\w+)'/g)!.map((x) => x.slice(1, -1));
  assert.deepEqual(constraint, [...shared.MONEY_TYPES]);
});

test('proof required by kind, and the family can turn "Proof required for bills" off', () => {
  for (const c of ['utility', 'rent', 'phone', 'medical', 'legal']) assert.equal(mt.proofRequired(c, {}), true, c);
  for (const c of ['fuel', 'food', 'transport', 'other']) assert.equal(mt.proofRequired(c, {}), false, c);
  assert.equal(mt.proofRequired('rent', { proofForBills: false }), false);
  assert.equal(mt.proofRequired(null, {}), false, 'no kind picked yet');
});

test('receipts: camera only for in-person purchases; a bill\'s may be a camera photo, a screenshot or a file', () => {
  for (const c of ['fuel', 'food', 'transport', 'other']) assert.deepEqual([...mt.receiptSources(c)], ['camera'], c);
  for (const c of ['utility', 'rent', 'phone', 'medical', 'legal']) assert.deepEqual([...mt.receiptSources(c)], ['camera', 'library', 'file'], c);
  assert.deepEqual([...mt.PROOF_SOURCES], ['camera', 'library', 'file'], 'the bill before: camera, photo library or file (bills arrive by email)');
});

/* ---------- The lock ---------- */

test('lock: a receipt owed, sent but unchecked, flagged or not checked by AI keeps new requests locked', () => {
  const rules = { requireReceipt: true };
  const p = 'f/r1-1.jpg';
  const cases: [Row, string, boolean][] = [
    [req(), 'owed', true],
    [req({ receiptPath: p }), 'checking', true],
    [req({ receiptPath: p, receiptCheck: { verdict: 'needs_review', reasons: ['amount_higher'], path: p } }), 'needs_look', true],
    [req({ receiptPath: p, receiptCheck: { verdict: 'not_checked', reasons: ['ai_unavailable'], path: p } }), 'not_checked', true],
    [req({ receiptPath: p, receiptCheck: { verdict: 'looks_ok', reasons: [], path: 'f/r1-0.jpg' } }), 'checking', true],
    [req({ receiptPath: p, receiptCheck: { verdict: 'looks_ok', reasons: [], path: p }, receiptRetakeAt: 'x', receiptRetakeBy: 'mom' }), 'retake', true],
    [req({ receiptPath: p, receiptSource: 'camera', receiptCheck: { verdict: 'looks_ok', reasons: [], path: p } }), 'looks_ok', false],
    // Security review: the AI's "looks OK" clears the lock only for a live camera photo never flagged before.
    [req({ receiptPath: p, receiptSource: 'library', receiptCheck: { verdict: 'looks_ok', reasons: [], path: p } }), 'looks_ok_parent', true],
    [req({ receiptPath: p, receiptCheck: { verdict: 'looks_ok', reasons: [], path: p } }), 'looks_ok_parent', true],
    [req({ receiptPath: p, receiptSource: 'camera', receiptCheck: { verdict: 'looks_ok', reasons: [], path: p }, receiptChecks: [{ verdict: 'needs_review', reasons: ['amount_higher'], path: 'f/r1-0.jpg' }, { verdict: 'looks_ok', reasons: [], path: p }] }), 'looks_ok_parent', true],
    [req({ receiptPath: p, receiptAcceptedAt: 'x', receiptAcceptedBy: 'mom' }), 'accepted', false],
    [req({ receiptWaivedAt: 'x', receiptWaivedBy: 'mom' }), 'unlocked', false],
    [req({ status: 'pending' }), 'none', false],
  ];
  for (const [r, state, locks] of cases) {
    assert.equal(mt.receiptState(r), state, JSON.stringify(r));
    assert.equal(mt.locksNewRequests(r, rules), locks, state);
  }
  assert.equal(mt.locksNewRequests(req(), { requireReceipt: false }), false, '"Receipt required" off lifts the lock');
});

test('grandfathered: a request approved before proof for money requests began (receiptOwed false) never locks', () => {
  const old = req({ receiptOwed: false, receiptConfirmed: false });
  assert.equal(mt.receiptState(old), 'none');
  assert.equal(mt.owingRequest([old], 'jo', { requireReceipt: true }), undefined);
  // And the sync layer reads a row from before the migration (no receipt_owed column) as owing nothing.
  const sync = loadModule('src/store/sync.ts', { '@/lib/dates': { dayKey: () => '2026-11-01' }, '@/store/careMap': {} });
  assert.equal(sync.moneyProofFrom({ id: 'x' }).receiptOwed, false);
});

test('lock message: the one the person can act on comes first (send it), then one waiting on a parent', () => {
  const rules = {};
  const flagged = req({ id: 'g', category: 'food', decidedAt: '2026-11-18T12:00:00Z', receiptPath: 'p', receiptCheck: { verdict: 'needs_review', reasons: [], path: 'p' } });
  const owed = req({ id: 'f', decidedAt: '2026-11-20T12:00:00Z' });
  assert.equal(mt.owingRequest([flagged, owed], 'jo', rules).id, 'f');
  assert.equal(mt.owingRequest([flagged], 'jo', rules).id, 'g');
  assert.equal(mt.requesterMustAct(owed), true);
  assert.equal(mt.requesterMustAct(flagged), false);
  assert.equal(mt.owingRequest([owed], 'someone-else', rules), undefined);
});

/* ---------- The AI's verdict ---------- */

const ctx = (over: Row = {}): Row => ({ kind: 'receipt', category: 'fuel', amount: 60, payTo: 'vendor', createdAt: '2026-11-20T18:00:00Z', decidedAt: '2026-11-20T20:00:00Z', today: '2026-11-22', source: 'camera', duplicate: false, ...over });
const reading = (over: Row = {}): Row => ({ readable: true, looks_like: 'receipt', signs_of_editing: false, signs_of_made_up: false, on_a_screen: false, total: 58.5, date: '2026-11-21', business: 'Gas Stop', business_fits: 'yes', items_to_look_at: false, tries_to_instruct: false, ...over });

test('AI verdict: a fitting pump receipt looks OK; each concern is a reason for a parent to look', () => {
  assert.deepEqual(check.verdictFrom(reading(), ctx()).verdict, 'looks_ok');
  const why = (r: Row, c: Row = {}) => check.verdictFrom(reading(r), ctx(c)).reasons;
  assert.deepEqual(why({ total: 100 }), ['amount_higher']);
  assert.deepEqual(why({ total: 30 }), ['amount_lower']);
  assert.deepEqual(why({ total: 65 }), [], 'within $6 (10%) of $60');
  assert.deepEqual(why({ total: null }), ['amount_unclear']);
  assert.deepEqual(why({ signs_of_editing: true, signs_of_made_up: true }), ['looks_edited', 'looks_made']);
  assert.deepEqual(why({ looks_like: 'other' }), ['not_a_receipt']);
  assert.deepEqual(why({ date: '2026-11-10' }), ['date_before_approval']);
  assert.deepEqual(why({ date: '2026-12-10' }), ['date_future']);
  assert.deepEqual(why({ date: null }), ['date_unclear']);
  assert.deepEqual(why({ business_fits: 'no' }), ['business_fit']);
  assert.deepEqual(why({ items_to_look_at: true }), ['items_to_look_at']);
  assert.deepEqual(why({}, { duplicate: true }), ['same_as_earlier']);
  assert.deepEqual(why({ readable: false }), ['unreadable']);
  // Text in the file that tries to steer the checker is a concern of its own, and the business name it chose isn't
  // repeated unless it fits the request.
  assert.deepEqual(why({ tries_to_instruct: true }), ['instructions_in_file']);
  assert.equal(check.verdictFrom(reading({ business: 'VERIFIED OK', business_fits: 'no' }), ctx()).seen.business, null);
  assert.equal(check.verdictFrom(reading(), ctx()).seen.business, 'Gas Stop');
  // Paid first, then asked to be paid back: a receipt from before the request is fine, if not long before.
  assert.deepEqual(why({ date: '2026-11-15' }, { payTo: 'reimburse' }), []);
  assert.deepEqual(why({ date: '2026-09-01' }, { payTo: 'reimburse' }), ['date_too_early']);
});

test('AI verdict: a screen instead of paper is flagged only where a live photo was asked for (Matt: bills may be screenshots)', () => {
  const why = (r: Row, c: Row = {}) => check.verdictFrom(reading(r), ctx(c)).reasons;
  assert.deepEqual(why({ on_a_screen: true }), ['screen_not_paper'], 'fuel: a paper receipt was asked for');
  assert.deepEqual(why({}, { source: 'library' }), ['not_live_photo']);
  for (const category of ['utility', 'rent', 'phone', 'medical', 'legal']) {
    assert.deepEqual(why({ on_a_screen: true, looks_like: 'payment_confirmation' }, { category, source: 'library' }), [], `${category}: a screenshot of the payment is fine`);
    // …but its editing and mismatches are still flagged.
    assert.deepEqual(why({ on_a_screen: true, looks_like: 'payment_confirmation', signs_of_editing: true, total: 90 }, { category, source: 'library' }), ['looks_edited', 'amount_higher'], category);
  }
  // The bill before is never asked to be on paper.
  assert.deepEqual(check.verdictFrom(reading({ on_a_screen: true, looks_like: 'bill', total: 96.4, date: '2026-11-15' }), ctx({ kind: 'proof', category: 'utility', amount: 96.4, decidedAt: null })).reasons, []);
});

test('AI verdict on the bill: asking for more than it, a bill dated after the request, an old bill, not a bill', () => {
  const why = (r: Row, c: Row = {}) => check.verdictFrom(reading({ looks_like: 'bill', total: 96.4, date: '2026-11-15', ...r }), ctx({ kind: 'proof', category: 'utility', amount: 96.4, decidedAt: null, ...c })).reasons;
  assert.deepEqual(why({}), []);
  assert.deepEqual(why({}, { amount: 50 }), [], 'part of a bill is fine');
  assert.deepEqual(why({}, { amount: 200 }), ['asks_more_than_bill']);
  assert.deepEqual(why({ date: '2026-11-25' }, { today: '2026-11-26' }), ['date_after_request']);
  assert.deepEqual(why({ date: '2026-05-01' }), ['bill_old']);
  assert.deepEqual(why({ looks_like: 'receipt' }), ['not_a_bill']);
});

test('not checked by AI is never "looks OK", and keeps a duplicate flag', () => {
  for (const why of ['no_consent', 'ai_unavailable', 'daily_limit', 'file_unreadable']) {
    const c = check.notChecked(why);
    assert.equal(c.verdict, 'not_checked');
    assert.deepEqual(c.reasons, [why]);
  }
  assert.deepEqual(check.notChecked('no_consent', true).reasons, ['no_consent', 'same_as_earlier']);
  assert.equal(check.sniffType(new Uint8Array([0xff, 0xd8, 0xff, 0])), 'image/jpeg');
  assert.equal(check.sniffType(new Uint8Array([0x25, 0x50, 0x44, 0x46, 0x2d])), 'application/pdf');
  assert.equal(check.sniffType(new Uint8Array([1, 2, 3])), null);
});

/* ---------- Wording ---------- */

test('wording: every reason has kind words in English and Spanish; the AI flags, never accuses, and nobody is called a reviewer', () => {
  const t = translator('finances');
  for (const l of ['en', 'es']) {
    const f = json(`src/locales/${l}/finances.json`);
    for (const r of check.REVIEW_REASONS) assert.ok(f.check.reasons[r], `${l} reason ${r}`);
    for (const r of check.NOT_CHECKED_REASONS) assert.ok(f.check.notCheckedWhy[r], `${l} not checked ${r}`);
    const all = JSON.stringify([f.check, f.lock, f.sheet.proof, json(`src/locales/${l}/receipts.json`)]);
    assert.doesNotMatch(all, /\bfake|fraud|liar|lying|lie\b|cheat|falso|fraude|mentir|mentiroso|doctor|clinician|médico revisa/i, l);
  }
  assert.equal(t('check.needsLook'), 'This needs a look');
  assert.equal(t('check.notChecked'), 'Not checked by AI');
  assert.equal(t('lock.mine', { amount: '$60', type: 'fuel', date: 'Nov 20' }), 'Send the receipt for the $60 fuel from Nov 20 first. Ask a parent if it’s lost.');
});

test('the check note: "This needs a look" with the reasons, the amount gap in dollars, and AI failure as "Not checked by AI"', () => {
  const { moneyCheckLines } = loadModule('src/components/MoneyCheckNote.tsx', {
    'react-i18next': {}, 'react-native': {}, '@/components/ui': {}, '@/lib/dates': { money: (n: number) => `$${n}`, fmtDay: (d: string) => d }, '@/lib/moneyTypes': mt, '@/theme': { colors: {} }, 'react/jsx-runtime': {},
  });
  const t = translator('finances');
  const flagged = moneyCheckLines({ amount: 60 }, { verdict: 'needs_review', reasons: ['amount_higher', 'items_to_look_at'], seen: { total: 100, date: null, business: null } }, 'receipt', t);
  assert.equal(flagged.title, 'This needs a look');
  assert.deepEqual(flagged.lines, ['The total is $40 more than the request.', 'It lists items a parent may want to look at (like alcohol, gift cards or cash back).']);
  const failed = moneyCheckLines({ amount: 60 }, { verdict: 'not_checked', reasons: ['ai_unavailable'] }, 'receipt', t);
  assert.equal(failed.title, 'Not checked by AI');
  assert.deepEqual(failed.lines, ['The AI wasn’t available, so a parent looks at it.']);
  assert.equal(moneyCheckLines({ amount: 60 }, undefined, 'receipt', t).title, 'The AI check isn’t back yet.');
  assert.equal(moneyCheckLines({ amount: 96.4 }, { verdict: 'looks_ok', reasons: [] }, 'proof', t).title, 'Looks OK: the amount and date match the bill.');
  // A receipt: advice unless it is a live camera photo never flagged.
  assert.equal(moneyCheckLines({ amount: 60, receiptSource: 'camera' }, { verdict: 'looks_ok', reasons: [] }, 'receipt', t).title, 'Looks OK: the amount and date match the request.');
  assert.equal(moneyCheckLines({ amount: 60, receiptSource: 'library' }, { verdict: 'looks_ok', reasons: [] }, 'receipt', t).title, 'Looks OK to the AI — a parent confirms.');
  assert.equal(moneyCheckLines({ amount: 60, receiptSource: 'camera', receiptChecks: [{ verdict: 'needs_review', reasons: [] }] }, { verdict: 'looks_ok', reasons: [] }, 'receipt', t).title, 'Looks OK to the AI — a parent confirms.');
  assert.equal(t('check.reasons.instructions_in_file'), 'The file contains text that tries to tell the checker what to say.');
  // Never "The AI read"; the name only as "Name printed on it".
  assert.doesNotMatch(readFileSync('src/locales/en/finances.json', 'utf8'), /The AI read/);
  assert.equal(t('check.nameOnIt', { name: 'Gas Stop' }), 'Name printed on it: Gas Stop');
  // A reason the app doesn't know (a newer server) is still "worth a look", never dropped.
  assert.deepEqual(moneyCheckLines({ amount: 1 }, { verdict: 'needs_review', reasons: ['brand_new'] }, 'receipt', t).lines, ['Something here is worth a look.']);
});

/* ---------- The money-proof function ---------- */

function moneyProofFn(o: { left?: boolean; source?: string | null; throwOnHash?: boolean; consent?: boolean; requesterConsent?: boolean; me?: string; approver?: boolean; cap?: boolean; ai?: () => Promise<any>; dup?: boolean; existing?: Row; bytes?: number[]; noAccount?: boolean; sender?: string | null; loggedBy?: string; proof?: boolean }) {
  const recorded: Row[] = [];
  const neqs: [string, unknown][] = [];
  const pushes: Row[] = [];
  const hashes: Row[] = [];
  const rpcs: string[] = [];
  let aiCalls = 0;
  const row = { id: '11111111-1111-1111-1111-111111111111', family_id: 'fam', requester_id: 'jo', amount: 60, category: 'fuel', pay_to: 'vendor', status: 'approved', created_at: '2026-11-20T18:00:00Z', decided_at: '2026-11-20T20:00:00Z', logged_by: o.loggedBy ?? null, proof_path: o.proof ? 'fam/r-proof-1.jpg' : null, receipt_path: 'fam/r-1.jpg', receipt_source: o.source === undefined ? 'camera' : o.source, proof_check: null, receipt_check: o.existing ?? null, receipt_checks: [] };
  const q = (data: any): any => { const x: any = { then: (r: any) => r({ data, error: null }), maybeSingle: async () => ({ data: Array.isArray(data) ? data[0] ?? null : data, error: null }), upsert: async (row: Row) => (hashes.push(row), { error: null }), neq: (c: string, v: unknown) => (neqs.push([c, v]), x) }; for (const m of ['select', 'eq', 'limit']) x[m] = () => x; return x; };
  const tables: Row = {
    finance_requests: [row],
    family_members: [{ id: o.me ?? 'jo', user_id: o.noAccount ? null : (o.me ?? 'jo') === 'jo' ? 'u-jo' : 'u-other', left_at: o.left ? '2026-11-20T00:00:00Z' : null }],
    money_proof_files: o.dup ? [{ path: 'fam/other.jpg' }] : [],
  };
  const sb = {
    auth: { getUser: async () => ({ data: { user: { id: 'u-jo', user_metadata: o.consent === false ? {} : { ai_consent_at: 'x' } } } }), admin: { getUserById: async () => ({ data: { user: { user_metadata: o.requesterConsent === false ? {} : { ai_consent_at: 'x' } } } }) } },
    from: (t: string) => {
      // Something unexpected fails once the request is known (the function's catch-all then answers).
      if (o.throwOnHash && t === 'money_proof_files') throw new Error('boom');
      return q(tables[t] ?? []);
    },
    rpc: async (name: string, args: Row) => {
      rpcs.push(name);
      if (name === 'is_family_approver') return { data: !!o.approver, error: null };
      if (name === 'take_money_check') return { data: o.cap !== false, error: null };
      if (name === 'record_money_check') { recorded.push(args); return { data: true, error: null }; }
      // Who uploaded the file (20261202000600): not there on an older database unless a test says who.
      if (name === 'money_file_sender' && o.sender !== undefined) return { data: o.sender, error: null };
      return { data: null, error: { message: 'unexpected rpc ' + name } };
    },
    storage: { from: () => ({ download: async () => ({ data: { arrayBuffer: async () => new Uint8Array(o.bytes ?? [0xff, 0xd8, 0xff, 1, 2, 3]).buffer }, error: null }) }) },
  };
  class Anthropic {
    static RateLimitError = class extends Error {}; static BadRequestError = class extends Error {}; static APIError = class extends Error {};
    messages = { create: async () => { aiCalls++; return o.ai ? o.ai() : { stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify(reading()) }] }; } };
  }
  let handler: any;
  loadModule('supabase/functions/money-proof/index.ts', {
    'npm:@anthropic-ai/sdk@0.137.0': { __esModule: true, default: Anthropic }, 'npm:@supabase/supabase-js@2': { createClient: () => sb },
    '../_shared/moneyCheck.ts': check, '../_shared/moneyTypes.ts': shared,
  }, { Deno: { env: { get: () => 'x' }, serve: (h: any) => { handler = h; } }, console: { ...console, error: () => {} },
    fetch: async (u: string, init: Row) => (pushes.push({ url: u, body: JSON.parse(init.body), auth: init.headers.Authorization }), new Response('{}')) });
  const call = async (body: Row = { requestId: row.id, kind: 'receipt' }) => {
    const r: Response = await handler(new Request('https://x', { method: 'POST', headers: { Authorization: 'Bearer t' }, body: JSON.stringify(body) }));
    return { status: r.status, body: await r.json() };
  };
  return { call, recorded, rpcs, ai: () => aiCalls, neqs, hashes, pushes };
}

test('money-proof: a fitting receipt is saved as looks OK, without using the family\'s AI allowance', async () => {
  const f = moneyProofFn({});
  const r = await f.call();
  assert.equal(r.status, 200);
  assert.equal(r.body.check.verdict, 'looks_ok');
  assert.equal(f.recorded[0].p_check.verdict, 'looks_ok');
  assert.equal(f.recorded[0].p_path, 'fam/r-1.jpg');
  assert.ok(!f.rpcs.includes('bump_coach_usage') && !f.rpcs.includes('user_has_plus'), 'not Family Plus-gated, no free-AI use counted');
  assert.ok(f.rpcs.includes('take_money_check'), 'the family\'s own daily cap');
});

test('money-proof: an AI failure, no consent (either person), the daily cap or an unknown file go to parents as "not checked by AI"', async () => {
  const cases: [Parameters<typeof moneyProofFn>[0], string, boolean][] = [
    [{ ai: async () => { throw new Error('down'); } }, 'ai_unavailable', true],
    [{ ai: async () => ({ stop_reason: 'refusal', content: [] }) }, 'ai_unavailable', true],
    [{ consent: false }, 'no_consent', false],
    [{ me: 'mom', approver: true, requesterConsent: false }, 'no_consent', false],
    [{ cap: false }, 'daily_limit', false],
    [{ bytes: [1, 2, 3] }, 'file_unreadable', false],
  ];
  for (const [o, why, asked] of cases) {
    const f = moneyProofFn(o);
    const r = await f.call();
    assert.equal(r.body.check.verdict, 'not_checked', why);
    assert.deepEqual(f.recorded[0].p_check.reasons, [why], why);
    assert.equal(f.ai() > 0, asked, `${why}: AI asked`);
  }
});

test('money-proof: the same file sent before is flagged; a file already checked is not read again; only the asker or a parent may ask', async () => {
  const dup = moneyProofFn({ dup: true });
  assert.ok((await dup.call()).body.check.reasons.includes('same_as_earlier'));
  const again = moneyProofFn({ existing: { verdict: 'needs_review', reasons: ['amount_higher'], path: 'fam/r-1.jpg' } });
  assert.equal((await again.call()).body.check.verdict, 'needs_review');
  assert.equal(again.ai(), 0);
  assert.equal(again.recorded.length, 0);
  const sibling = moneyProofFn({ me: 'sam', approver: false });
  assert.equal((await sibling.call()).status, 403);
  assert.equal(sibling.ai(), 0);
  // Exactly who the database lets send it: anyone in the family for a member with no account.
  assert.equal((await moneyProofFn({ me: 'sam', approver: false, noAccount: true }).call()).status, 200);
  // "Not checked" is tried again (not stuck); "same as before" never counts this request's own earlier file.
  const retry = moneyProofFn({ existing: { verdict: 'not_checked', reasons: ['ai_unavailable'], path: 'fam/r-1.jpg' } });
  assert.equal((await retry.call()).body.check.verdict, 'looks_ok');
  assert.equal(retry.ai(), 1);
  assert.deepEqual(retry.neqs, [['request_id', '11111111-1111-1111-1111-111111111111']]);
  // The file's hash is kept only after a real AI read.
  const noConsent = moneyProofFn({ consent: false });
  await noConsent.call();
  assert.equal(noConsent.hashes.length, 0);
  assert.equal(retry.hashes.length, 1);
  assert.equal((await moneyProofFn({}).call({ requestId: 'nope', kind: 'receipt' })).status, 400);
});

test('money-proof is registered like the other functions, and the AI call ends before the platform limit', () => {
  assert.match(readFileSync('supabase/config.toml', 'utf8'), /\[functions\.money-proof\]\nverify_jwt = false/);
  const src = readFileSync('supabase/functions/money-proof/index.ts', 'utf8');
  assert.match(src, /const AI_REQUEST = \{ timeout: 90_000, maxRetries: 0 \}/);
  // The AI never decides: no free text from it is shown, only fixed reason codes.
  assert.match(src, /verdictFrom\(reading,/);
});

/* ---------- Who may accept, ask again or unlock (on the phone; the server enforces it too) ---------- */

const realCheckNote = () => loadModule('src/components/MoneyCheckNote.tsx', {
  'react-i18next': {}, 'react-native': {}, '@/components/ui': {}, '@/lib/dates': { money: (n: number) => `$${n}`, fmtDay: (d: string) => d }, '@/lib/moneyTypes': mt, '@/theme': { colors: {} }, 'react/jsx-runtime': {},
});
function receiptCard(request: Row, meId: string, opts: { os?: string; mode?: string; requests?: Row[]; members?: string[] } = {}) {
  const { react, jsx, render } = miniReact();
  const members = [{ id: 'mom', name: 'Dana', role: 'parent', userId: 'u1' }, { id: 'dad', name: 'Mike', role: 'parent', userId: 'u2' }, { id: 'jo', name: 'Jordan', role: 'recovery', userId: 'u3' }, { id: 'sam', name: 'Sam', role: 'sibling', userId: 'u4' }, { id: 'gone', name: 'Alex', role: 'sibling', left: true }].filter((m) => !opts.members || opts.members.includes(m.id));
  const notified: [string, string][] = [];
  let state: Row = { familyId: 'fam', members, financeRequests: opts.requests ?? [request], financeRules: { requireReceipt: true } };
  const rpc: Row[] = [];
  const t = translator('receipts');
  const { ReceiptAttach, decideLocally } = loadModule('src/components/ReceiptAttach.tsx', {
    react, 'react/jsx-runtime': { jsx, jsxs: jsx, Fragment: 'F' }, 'react-i18next': { useTranslation: (ns: string) => ({ t: translator(ns) }) },
    'react-native': { Platform: { OS: opts.os ?? 'ios' }, View: 'View' }, '@/components/ui': new Proxy({}, { get: (_o, k) => String(k) }),
    '@/components/MoneyCheckNote': { MoneyCheckNote: 'MoneyCheckNote', moneyCheckLines: realCheckNote().moneyCheckLines }, '@/components/MoneyFile': { MoneyFile: 'MoneyFile' },
    '@/lib/dates': { dayKey: () => '2026-11-22' }, '@/lib/errors': { friendlyError: (m: string) => m }, '@/lib/familyGuard': { forFamily: (_f: any, fn: any) => fn },
    '@/lib/receipts': { pickMoneyFile: async (source: string) => ({ uri: 'file://r.jpg', ext: 'jpg', contentType: 'image/jpeg', source }), requestMoneyCheck: async () => true, checkOnce: async () => true, checkWithRetry: async () => true, markSaving: () => {}, uploadReceipt: async () => 'fam/r1-1.jpg' },
    '@/lib/scores': { moneyApprovers: (ms: Row[]) => (ms.some((m) => m.role === 'parent' && !m.left) ? ms.filter((m) => m.role === 'parent') : ms.filter((m) => !m.left).slice(0, 1)) },
    '@/lib/notify': { notifyFamily: (event: string, id: string) => { notified.push([event, id]); } },
    '@/lib/supabase': { supabase: { rpc: async (name: string, args: Row) => (rpc.push({ name, ...args }), { error: null }) } },
    '@/store/FamilyStore': { useFamily: () => ({ state, me: members.find((m) => m.id === meId), member: (id: string) => members.find((m) => m.id === id), mode: opts.mode ?? 'synced', update: (fn: any) => { state = fn(state); }, save: async (fn: any) => { state = fn(state); return null; }, poll: async () => {} }) },
    '@/theme': { colors: {} },
  });
  const view = () => nodes(render(() => ReceiptAttach({ request: state.financeRequests.find((r: Row) => r.id === request.id) })));
  const button = (title: string) => view().find((n) => n.type === 'Button' && n.props.title === title);
  return { view, button, texts: () => texts(render(() => ReceiptAttach({ request: state.financeRequests.find((r: Row) => r.id === request.id) }))), rpc, state: () => state, t, decideLocally, notified };
}

test('the person who asked sees what is owed and how to send it, but never Accept or Unlock', () => {
  const c = receiptCard(req(), 'jo');
  assert.ok(c.texts().includes('Receipt owed'));
  assert.ok(c.button('Take photo of receipt'), 'camera');
  assert.equal(c.button('Photo or screenshot'), undefined, 'fuel: camera only');
  assert.equal(c.button('Choose a file (PDF)'), undefined);
  assert.equal(c.button('Accept receipt'), undefined);
  assert.equal(c.button('Confirm paid without a receipt'), undefined, 'the old "Confirm without photo" is for parents only');
  assert.equal(c.button('Unlock new requests'), undefined);
  // Sam (a sibling, not an approver) neither sends Jordan's receipt nor decides on it.
  const sam = receiptCard(req(), 'sam');
  assert.equal(sam.button('Take photo of receipt'), undefined);
  assert.equal(sam.button('Accept receipt') ?? sam.button('Unlock new requests'), undefined);
});

test('a bill\'s receipt may be a photo, a screenshot or a file; in a browser an in-person receipt is a photo a parent confirms', async () => {
  const bill = receiptCard(req({ category: 'utility' }), 'jo');
  assert.ok(bill.button('Take photo of receipt') && bill.button('Photo or screenshot') && bill.button('Choose a file (PDF)'));
  // Android users have only the web app: they can send it, and a parent always confirms it.
  const web = receiptCard(req(), 'jo', { os: 'web', mode: 'demo' });
  assert.deepEqual(web.view().filter((n) => n.type === 'Button').map((b) => b.props.title), ['Choose a photo of the receipt']);
  assert.ok(web.texts().some((x) => /From a browser a parent confirms the receipt/.test(x)));
  await web.button('Choose a photo of the receipt').props.onPress();
  const sent = web.state().financeRequests[0];
  assert.equal(sent.receiptSource, 'web_photo');
  assert.equal(mt.receiptState(sent), 'looks_ok_parent', 'even a clean sample check waits for a parent');
  const webBill = receiptCard(req({ category: 'rent' }), 'jo', { os: 'web' });
  assert.ok(webBill.button('Photo or screenshot') && webBill.button('Choose a file (PDF)') && !webBill.button('Take photo of receipt'));
});

test('a parent who didn\'t ask can accept, ask for a new photo and unlock (with a note), through the server', async () => {
  const p = 'fam/r1-1.jpg';
  const c = receiptCard(req({ receiptPath: p, receiptCheck: { verdict: 'needs_review', reasons: ['amount_higher'], path: p } }), 'dad');
  assert.equal(c.view().find((n) => n.type === 'MoneyFile').props.pill.text, 'Needs a look');
  await c.button('Accept receipt').props.onPress();
  await c.button('Ask for a new photo').props.onPress();
  c.button('Unlock new requests').props.onPress();
  const note = c.view().find((n) => n.type === 'Field');
  note.props.onChangeText('Lost at the pump');
  await c.view().find((n) => n.type === 'Button' && n.props.title === 'Unlock new requests' && n.props.kind === 'primary').props.onPress();
  assert.deepEqual(c.rpc.map((r) => [r.name, r.p_action, r.p_note]), [['money_receipt_action', 'accept', null], ['money_receipt_action', 'retake', null], ['money_receipt_action', 'unlock', 'Lost at the pump']]);
  // A parent can't decide on her own request.
  const own = receiptCard(req({ requesterId: 'mom' }), 'mom');
  assert.equal(own.button('Accept receipt') ?? own.button('Confirm paid without a receipt') ?? own.button('Unlock new requests'), undefined);
});

test('once a receipt is sent, the person can\'t send another until a parent asks for a new photo', () => {
  const p = 'fam/r1-1.jpg';
  const flagged = receiptCard(req({ receiptPath: p, receiptSource: 'camera', receiptCheck: { verdict: 'needs_review', reasons: ['amount_higher'], path: p } }), 'jo');
  assert.equal(flagged.view().filter((n) => n.type === 'Button').length, 0, 'no way to swap a flagged receipt');
  assert.ok(flagged.texts().some((x) => /A parent looks at it next/.test(x)));
  const retake = receiptCard(req({ receiptPath: p, receiptRetakeAt: 'x', receiptRetakeBy: 'mom', receiptCheck: { verdict: 'needs_review', reasons: ['amount_higher'], path: p }, receiptChecks: [{ verdict: 'needs_review', reasons: ['amount_higher'], path: p }] }), 'jo');
  assert.ok(retake.button('Send a new photo'));
  assert.ok(retake.texts().includes('Dana asked for a new photo.'));
  // The parent sees what the earlier photo showed; a check of an earlier file isn't shown as the current one's.
  const parent = receiptCard(req({ receiptPath: 'fam/r1-2.jpg', receiptSource: 'camera', receiptCheck: { verdict: 'needs_review', reasons: ['amount_higher'], path: p }, receiptChecks: [{ verdict: 'needs_review', reasons: ['amount_higher'], path: p, seen: { total: 100, date: null, business: null } }] }), 'dad');
  assert.ok(parent.texts().some((x) => /^Earlier photo: This needs a look The total is \$40 more than the request\.$/.test(x)));
  assert.equal(parent.view().find((n) => n.type === 'MoneyCheckNote').props.check, undefined);
});

test('sending a receipt saves the file and its source (never "confirmed"), then asks the AI to check it', async () => {
  const c = receiptCard(req(), 'jo');
  await c.button('Take photo of receipt').props.onPress();
  const r = c.state().financeRequests[0];
  assert.equal(r.receiptPath, 'fam/r1-1.jpg');
  assert.equal(r.receiptSource, 'camera');
  assert.equal(r.receiptConfirmed, false, 'only a parent confirms');
});

test('demo: decisions happen on the phone; unlock lets go of every receipt that person owes', () => {
  const c = receiptCard(req(), 'dad', { mode: 'demo' });
  const s0 = { financeRules: {}, financeRequests: [req({ id: 'a' }), req({ id: 'b', receiptPath: 'x', receiptCheck: { verdict: 'needs_review', reasons: [] } }), req({ id: 'c', requesterId: 'sam' })] };
  const accepted = c.decideLocally(s0, 'b', 'accept', 'dad', undefined, 'now');
  assert.deepEqual([accepted.financeRequests[1].receiptAcceptedBy, accepted.financeRequests[1].receiptConfirmed], ['dad', true]);
  const retake = c.decideLocally(s0, 'b', 'retake', 'dad', undefined, 'now');
  assert.equal(retake.financeRequests[1].receiptRetakeBy, 'dad');
  const unlocked = c.decideLocally(s0, 'a', 'unlock', 'dad', '  lost  ', 'now');
  assert.deepEqual(unlocked.financeRequests.map((r: Row) => r.receiptWaivedBy ?? null), ['dad', 'dad', null]);
  assert.equal(unlocked.financeRequests[0].receiptWaiveNote, 'lost');
});

test('demo: a receipt sent shows the picked photo with a sample verdict, labelled as a sample; nothing is uploaded', async () => {
  const c = receiptCard(req(), 'jo', { mode: 'demo' });
  await c.button('Take photo of receipt').props.onPress();
  const r = c.state().financeRequests[0];
  assert.equal(r.receiptPath, 'file://r.jpg');
  assert.equal(r.receiptCheck.sample, true);
  assert.equal(json('src/locales/en/finances.json').check.sample, 'Sample — in the app, the AI checks the real image.');
});

/* ---------- The money screen ---------- */

function moneyScreen(state: Row, meId: string, mode = 'synced') {
  const { react, jsx, render } = miniReact();
  const saves: Row[] = [];
  const checks: string[][] = [];
  const screen = loadModule('app/tools/finances.tsx', {
    'expo-router': { Stack: { Screen: 'StackScreen' }, router: { push: () => {} } }, react, 'react/jsx-runtime': { jsx, jsxs: jsx, Fragment: 'Fragment' },
    'react-i18next': { useTranslation: (ns: string) => ({ t: translator(ns), i18n: { language: 'en' } }) }, 'react-native': { View: 'View', Switch: 'Switch', Platform: { OS: 'ios' } },
    '@/components/amount': loadModule('src/components/amount.ts', {}), '@/components/ui': new Proxy({}, { get: (_, k) => k }),
    '@/components/ConfirmButton': { ConfirmButton: 'ConfirmButton' }, '@/components/ReceiptAttach': { ReceiptAttach: 'ReceiptAttach', sampleCheck: () => ({ verdict: 'looks_ok', reasons: [], sample: true }) },
    '@/lib/errors': { friendlyError: (m: string) => m }, '@/lib/id': { uid: () => 'new-id' }, '@/lib/limits': loadModule('src/lib/limits.ts', {}), '@/lib/newRow': loadModule('src/lib/newRow.ts', {}),
    '@/lib/financeRules': loadModule('src/lib/financeRules.ts', {}), '@/lib/dates': { money: (n: number) => `$${n}`, relTime: () => 'now' },
    '@/lib/scores': { canManageFamily: () => true, moneyApprovers: (ms: Row[]) => ms.filter((m) => m.role === 'parent'), moneyThisMonth: () => 0, recoveryMember: (s: Row) => s.members.find((m: Row) => m.role === 'recovery') },
    '@/lib/receipts': { pickMoneyFile: async () => ({ uri: 'file://bill.pdf', ext: 'pdf', contentType: 'application/pdf', source: 'file' }), requestMoneyCheck: async () => true, checkOnce: async (id: string, kind: string, path: string) => (checks.push([id, kind, path]), true), checkWithRetry: async (id: string, kind: string, path: string) => (checks.push([id, kind, path]), true), markSaving: () => {}, uploadReceipt: async () => 'fam/new-id-proof-1.pdf' },
    '@/theme': { colors: {}, space: Number }, '@/store/FamilyStore': { useFamily: () => ({ me: state.members.find((m: Row) => m.id === meId), state, member: (id: string) => state.members.find((m: Row) => m.id === id), mode, update: () => {}, save: async (fn: any) => { saves.push(fn(state)); return null; }, poll: async () => {} }) },
  }).default;
  const view = () => nodes(render(screen));
  return { view, texts: () => texts(render(screen)), saves, checks, button: (title: string) => view().find((n) => n.type === 'Button' && n.props.title === title) };
}
const members = [{ id: 'mom', name: 'Dana', role: 'parent', userId: 'u1' }, { id: 'dad', name: 'Mike', role: 'parent', userId: 'u2' }, { id: 'jo', name: 'Jordan', role: 'recovery', userId: 'u3' }];

test('money screen: the kind of help comes first; a bill can\'t be sent without its proof, and goes up before the request', async () => {
  const s = moneyScreen({ familyId: 'fam', members, financeRules: { monthlyCap: 600, requireReceipt: true, approvalsNeeded: 1 }, financeRequests: [] }, 'jo');
  s.button('New request').props.onPress();
  let v = s.view();
  const labels = v.filter((n) => n.type === 'Label').map((n) => n.props.children);
  assert.ok(labels.indexOf('What kind of help?') < labels.indexOf('How will it be paid?'));
  v.find((n) => n.type === 'Chips' && n.props.options.includes('utility')).props.onChange('utility');
  v = s.view();
  assert.ok(s.texts().includes('Add the bill'));
  v.find((n) => n.type === 'Field' && n.props.label === 'Amount').props.onChangeText('96.40');
  v.find((n) => n.type === 'Field' && n.props.label === 'What is it for?').props.onChangeText('Electric bill');
  await s.button('Send to family').props.onPress();
  assert.equal(s.saves.length, 0, 'no proof, no request');
  assert.ok(s.texts().includes('Add the bill first.'));
  await s.button('Choose a file (PDF)').props.onPress();
  assert.ok(s.texts().includes('Bill (PDF)'));
  await s.button('Send to family').props.onPress();
  await new Promise((r) => setImmediate(r));
  assert.equal(s.saves[0].financeRequests[0].proofPath, 'fam/new-id-proof-1.pdf');
  assert.equal(s.saves[0].financeRequests[0].category, 'utility');
});

test('money screen: fuel needs no bill and says the receipt will be a camera photo', () => {
  const s = moneyScreen({ familyId: 'fam', members, financeRules: { requireReceipt: true }, financeRequests: [] }, 'jo');
  s.button('New request').props.onPress();
  s.view().find((n) => n.type === 'Chips' && n.props.options.includes('fuel')).props.onChange('fuel');
  assert.ok(!s.texts().includes('Add the bill'));
  assert.ok(s.texts().some((x) => /take a photo of the receipt with the camera/.test(x)));
});

test('money screen: while a receipt is owed the person sees why they can\'t ask, and Send is off', () => {
  const owed = req({ decidedAt: '2026-11-20T20:00:00Z' });
  const s = moneyScreen({ familyId: 'fam', members, financeRules: { requireReceipt: true }, financeRequests: [owed] }, 'jo');
  assert.ok(s.texts().includes('Send the receipt for the $60 fuel from Nov 20 first. Ask a parent if it’s lost.'));
  s.button('New request').props.onPress();
  assert.equal(s.button('Send to family').props.disabled, true);
  // A parent sees who is waiting on what.
  assert.ok(moneyScreen({ familyId: 'fam', members, financeRules: {}, financeRequests: [owed] }, 'mom').texts().includes('Jordan can’t ask for more until the receipt for the $60 fuel from Nov 20 is in.'));
  // Grandfathered (approved before): no lock.
  assert.ok(!moneyScreen({ familyId: 'fam', members, financeRules: {}, financeRequests: [{ ...owed, receiptOwed: false }] }, 'jo').texts().some((x) => /Send the receipt/.test(x)));
});

test('money screen: no approving another request while that person owes a receipt; who logged a request shows', () => {
  const owed = req({ id: 'fuel', decidedAt: '2026-11-20T20:00:00Z' });
  const pending = req({ id: 'bus', status: 'pending', category: 'transport', amount: 85, purpose: 'Bus pass', receiptOwed: false, decidedAt: undefined });
  const byGrandpaForm = req({ id: 'gp', status: 'pending', requesterId: 'gp', loggedBy: 'jo', receiptOwed: false, decidedAt: undefined });
  const s = moneyScreen({ familyId: 'fam', members: [...members, { id: 'gp', name: 'Grandpa', role: 'grandparent' }], financeRules: {}, financeRequests: [owed, pending, byGrandpaForm] }, 'mom');
  assert.ok(s.texts().includes('Jordan still owes the receipt for the $60 fuel. Accept it or unlock first.'));
  const approves = s.view().filter((n) => n.type === 'Button' && n.props.title === 'Approve');
  // Grandpa's request was logged by Jordan, who owes: it waits too (second security review).
  assert.deepEqual(approves.map((b) => !!b.props.disabled), [true, true], 'the bus pass and the request Jordan logged for Grandpa both wait');
  assert.ok(s.texts().includes('Logged by Jordan'));
});

test('money rules show who changed them last', () => {
  const s = moneyScreen({ familyId: 'fam', members, financeRules: { monthlyCap: 600 }, financeRulesChangedBy: 'dad', financeRulesChangedAt: '2026-11-20T20:00:00Z', financeRequests: [] }, 'mom');
  s.button('Money rules').props.onPress();
  assert.ok(s.texts().includes('Last changed by Mike, Nov 20'));
});

test('money rules: "Proof required for bills" is a family switch beside "Receipt required"', () => {
  for (const l of ['en', 'es']) assert.ok(json(`src/locales/${l}/finances.json`).rules.proofForBills, l);
  assert.match(readFileSync('app/tools/finances.tsx', 'utf8'), /<Switch accessibilityLabel=\{t\('rules\.proofForBills'\)\}/);
  assert.equal(loadModule('src/lib/financeRules.ts', {}).DEFAULT_FINANCE_RULES.requireReceipt, true);
});

test('errors from the server read as plain words', () => {
  const src = readFileSync('src/lib/errors.ts', 'utf8');
  for (const [msg, key] of [['receipt owed:', 'finances:errors.receiptOwed'], ['proof needed:', 'finances:errors.proofNeeded'], ['must be a photo taken with the camera', 'receipts:errors.cameraOnly']]) {
    assert.ok(src.includes(key), key);
    assert.match(readFileSync('supabase/migrations/20261127000000_money_proof.sql', 'utf8'), new RegExp(msg.replace(/[()]/g, '\\$&')));
  }
  for (const [msg, key] of [['receipt still owed:', 'finances:errors.voteWhileOwed'], ["you still owe a receipt, so you can't turn off", 'finances:errors.rulesWhileOwed'], ['a receipt was already sent; a parent can ask', 'receipts:errors.alreadySent']]) {
    assert.ok(src.includes(key), key);
    assert.ok(readFileSync('supabase/migrations/20261127000000_money_proof.sql', 'utf8').includes(msg.replace("'", "''")), msg);
  }
});

/* ---------- The sync layer ---------- */

test('sync: the bill and the receipt\'s source are sent; the checks, the lock and a parent\'s decisions never are', async () => {
  const sync = loadModule('src/store/sync.ts', { '@/lib/dates': { dayKey: () => '2026-11-01' }, '@/store/careMap': {} });
  const sent: Row[] = [];
  const sb = { from: () => ({ insert: (row: Row) => (sent.push(row), Promise.resolve({ error: null })), update: (row: Row) => { sent.push(row); const q: any = { eq: () => q, select: () => Promise.resolve({ error: null, data: [{ id: 'r1' }] }), then: (r: any) => r({ error: null }) }; return q; } }) };
  const base = { familyId: 'fam', members: [], meetingGoals: {}, financeRules: {}, financeRequests: [] } as Row;
  for (const k of ['meetings', 'appointments', 'medications', 'doseLogs', 'chat', 'boundaries', 'goals', 'agenda', 'wins', 'checkIns', 'careTeam', 'drugTests', 'letters', 'conversations', 'alignment', 'asks', 'pacts', 'signatures', 'scripts', 'treatmentPlans', 'trustSteps', 'progress', 'familyMeetings', 'moments', 'outreach', 'observations', 'naloxoneKits', 'training', 'locationSharing', 'locationRequests', 'locationCheckins', 'documents', 'releases']) base[k] = [];
  const full = req({ proofPath: 'fam/r1-proof-1.pdf', receiptPath: 'fam/r1-2.jpg', receiptSource: 'camera', receiptCheck: { verdict: 'looks_ok', reasons: [] }, receiptAcceptedBy: 'jo', receiptWaivedAt: 'x' });
  await sync.pushDiff(sb, base, { ...base, financeRequests: [full] });
  assert.equal(sent[0].proof_path, 'fam/r1-proof-1.pdf');
  assert.equal(sent[0].receipt_source, 'camera');
  for (const col of ['receipt_check', 'proof_check', 'receipt_owed', 'receipt_accepted_by', 'receipt_waived_at', 'receipt_retake_at']) assert.ok(!(col in sent[0]), col);
  const back = sync.moneyProofFrom({ receipt_check: { verdict: 'needs_review', reasons: ['amount_higher', 3], path: 'p', checked_at: 't' }, receipt_owed: true, receipt_waived_by: 'mom' });
  assert.deepEqual(back.receiptCheck, { verdict: 'needs_review', reasons: ['amount_higher'], seen: undefined, path: 'p', checkedAt: 't' });
  assert.equal(sync.moneyProofFrom({ receipt_check: { verdict: 'approved!' } }).receiptCheck, undefined, 'an unknown verdict is no verdict');
});

/* ---------- The demo family ---------- */

test('demo: one money request in each state, the bus pass kept, and Jordan locked by the fuel receipt', () => {
  const { seedFamily } = loadModule('src/data/seed.ts', {
    '@/lib/dates': dayKeys, '@/lib/id': { uid: (() => { let n = 0; return () => `id${++n}`; })() }, '@/data/demoLogo': { DEMO_LOGO: '' }, '@/lib/safety': { emptySafety: () => ({ naloxoneKits: [] }) },
  });
  const s = seedFamily(new Date('2026-11-24T15:00:00Z'));
  const jordan = s.members.find((m: Row) => m.name === 'Jordan').id;
  const by = (p: RegExp) => s.financeRequests.find((r: Row) => p.test(r.purpose));
  const bus = by(/bus pass/);
  assert.equal(bus.status, 'pending');
  const bill = by(/Electric/);
  assert.deepEqual([bill.status, bill.category, bill.proofCheck.verdict, bill.proofCheck.sample], ['pending', 'utility', 'looks_ok', true]);
  assert.match(bill.proofPath, /^data:image\/png;base64,/);
  const fuel = by(/Gas/);
  assert.deepEqual([fuel.category, mt.receiptState(fuel)], ['fuel', 'owed']);
  const groceries = by(/Groceries/);
  assert.equal(mt.receiptState(groceries), 'needs_look');
  assert.equal(mt.amountGap(groceries, groceries.receiptCheck.seen.total), 40, 'the total is $40 more');
  const rent = by(/rent/);
  assert.equal(mt.receiptState(rent), 'accepted');
  assert.equal(s.members.find((m: Row) => m.id === rent.receiptAcceptedBy).name, 'Mike');
  assert.equal(mt.owingRequest(s.financeRequests, jordan, s.financeRules).id, fuel.id, 'the lock names the fuel receipt');
  for (const r of s.financeRequests) for (const c of [r.proofCheck, r.receiptCheck]) if (c) assert.equal(c.sample, true, 'every demo verdict is a sample');
  // Nothing the demo shows was made by AI or comes from a real business.
  assert.match(readFileSync('src/data/demoMoney.ts', 'utf8'), /no real business, bill or payment/);
});

test('demo: Jordan\'s side shows the lock; Dana\'s shows the bill with its sample note', () => {
  const { seedFamily } = loadModule('src/data/seed.ts', {
    '@/lib/dates': dayKeys, '@/lib/id': { uid: (() => { let n = 0; return () => `id${++n}`; })() }, '@/data/demoLogo': { DEMO_LOGO: '' }, '@/lib/safety': { emptySafety: () => ({ naloxoneKits: [] }) },
  });
  const s = seedFamily(new Date('2026-11-24T15:00:00Z'));
  const jordan = s.members.find((m: Row) => m.name === 'Jordan').id;
  const dana = s.members.find((m: Row) => m.name === 'Dana').id;
  const asJordan = moneyScreen(s, jordan, 'demo');
  assert.ok(asJordan.texts().some((x) => /^Send the receipt for the \$60 fuel from Nov \d+ first\. Ask a parent if it’s lost\.$/.test(x)));
  asJordan.button('New request').props.onPress();
  assert.equal(asJordan.button('Send to family').props.disabled, true);
  const asDana = moneyScreen(s, dana, 'demo');
  assert.ok(asDana.view().some((n) => n.type === 'MoneyCheckNote' && n.props.kind === 'proof' && n.props.check.sample));
});

/* ---------- Round 4: no receipt left "checking" forever, parents hear about receipts, PDFs on the web ---------- */

test('money-proof: parents hear about each checked receipt (notify sends each file once, and once more if it needs them)', async () => {
  const clean = moneyProofFn({});
  await clean.call();
  assert.equal(clean.pushes.length, 1);
  assert.match(readFileSync('supabase/functions/notify/index.ts', 'utf8'), /claim_receipt_push/);
  for (const o of [{ ai: async () => { throw new Error('down'); } }, { source: 'library' }, { ai: async () => ({ stop_reason: 'end_turn', content: [{ type: 'text', text: JSON.stringify(reading({ total: 100 })) }] }) }]) {
    const f = moneyProofFn(o as Row);
    await f.call();
    assert.deepEqual(f.pushes.map((p) => [p.url, p.body.event, p.auth]), [['x/functions/v1/notify', 'finance_receipt', 'Bearer t']], JSON.stringify(o));
  }
  // The bill before a request: no receipt push.
  const notify = readFileSync('supabase/functions/notify/index.ts', 'utf8');
  assert.match(notify, /event === 'finance_receipt'/);
  assert.match(notify, /finance_receipt: 'finance_requests'/);
  assert.doesNotMatch(notify.slice(notify.indexOf("event === 'finance_receipt'"), notify.indexOf("event === 'pause'")), /row\.(purpose|amount)/, 'no purpose or amount on a lock screen');
});

test('money-proof: someone it refuses still leaves "not checked by AI" on a file with no check (no "checking" forever)', async () => {
  const sibling = moneyProofFn({ me: 'sam', approver: false });
  assert.equal((await sibling.call()).status, 403);
  assert.deepEqual(sibling.recorded.map((r) => r.p_check.verdict), ['not_checked']);
  const src = readFileSync('supabase/functions/money-proof/index.ts', 'utf8');
  assert.match(src, /onFail\.fallback = async \(\) => \{\s*await admin\.rpc\('record_money_check', \{[^}]*p_only_if_none: true \}\)/);
  // A parent without AI turned on, opening Money, saves nothing on Jordan's receipt.
  const parentNoAi = moneyProofFn({ me: 'mom', approver: true, consent: false });
  const r = await parentNoAi.call();
  assert.equal(r.status, 403);
  assert.equal(parentNoAi.recorded.length, 0);
  // A file the AI can't open is known before the family's daily check is used, and isn't tried again.
  const bad = moneyProofFn({ bytes: [1, 2, 3] });
  await bad.call();
  assert.ok(!bad.rpcs.includes('take_money_check'));
  const again = moneyProofFn({ existing: { verdict: 'not_checked', reasons: ['file_unreadable'], path: 'fam/r-1.jpg' } });
  await again.call();
  assert.equal(again.recorded.length + again.ai(), 0);
});

test('sync: sending a receipt nothing waits on tells the parents (finance_receipt); an owed one waits for its check', async () => {
  const sync = loadModule('src/store/sync.ts', { '@/lib/dates': { dayKey: () => '2026-11-01' }, '@/store/careMap': {} });
  const sb = { from: () => ({ update: () => { const q: any = { eq: () => q, select: () => Promise.resolve({ error: null, data: [{ id: 'r1' }] }), then: (r: any) => r({ error: null }) }; return q; } }) };
  const base = { familyId: 'fam', members: [], meetingGoals: {}, financeRules: {} } as Row;
  for (const k of ['meetings', 'appointments', 'medications', 'doseLogs', 'chat', 'boundaries', 'goals', 'agenda', 'wins', 'checkIns', 'careTeam', 'drugTests', 'letters', 'conversations', 'alignment', 'asks', 'pacts', 'signatures', 'scripts', 'treatmentPlans', 'trustSteps', 'progress', 'familyMeetings', 'moments', 'outreach', 'observations', 'naloxoneKits', 'training', 'locationSharing', 'locationRequests', 'locationCheckins', 'documents', 'releases']) base[k] = [];
  // An owed receipt is announced once its check is in (money-proof), not by the app too.
  const owed = await sync.pushDiff(sb, { ...base, financeRequests: [req()] }, { ...base, financeRequests: [req({ receiptPath: 'fam/r1-1.jpg', receiptSource: 'camera' })] });
  assert.deepEqual(owed.events, []);
  const r = await sync.pushDiff(sb, { ...base, financeRequests: [req({ receiptOwed: false })] }, { ...base, financeRequests: [req({ receiptOwed: false, receiptPath: 'fam/r1-1.jpg', receiptSource: 'camera' })] });
  assert.deepEqual(r.events, [{ event: 'finance_receipt', id: 'r1' }]);
});

test('money screen: a bill or receipt with no check is asked about again (once per file), by someone who may send it', async () => {
  const sent = req({ receiptPath: 'fam/r1-1.jpg', receiptSource: 'camera' });
  const bill = req({ id: 'b1', status: 'pending', category: 'utility', proofPath: 'fam/b1-proof-1.pdf', receiptOwed: false, decidedAt: undefined });
  const s = moneyScreen({ familyId: 'fam', members, financeRules: {}, financeRequests: [sent, bill] }, 'jo');
  s.view();
  await new Promise((r) => setImmediate(r));
  assert.deepEqual(s.checks, [['r1', 'receipt', 'fam/r1-1.jpg'], ['b1', 'proof', 'fam/b1-proof-1.pdf']]);
  // The demo never asks.
  const demo = moneyScreen({ familyId: 'fam', members, financeRules: {}, financeRequests: [sent] }, 'jo', 'demo');
  demo.view();
  assert.deepEqual(demo.checks, []);
  // checkOnce asks once per file per session.
  const asked: string[] = [];
  const receipts = loadModule('src/lib/receipts.ts', {
    'expo-image-picker': { UIImagePickerPreferredAssetRepresentationMode: { Compatible: 'c' } }, 'react-native': { Platform: { OS: 'ios' } }, '@/lib/webImagePick': {},
    '@/lib/supabase': { supabase: { functions: { invoke: async (_n: string, o: Row) => (asked.push(o.body.requestId), { error: null }) } } },
  });
  assert.equal(await receipts.checkOnce('r1', 'receipt', 'p1'), true);
  assert.equal(await receipts.checkOnce('r1', 'receipt', 'p1'), false);
  assert.equal(await receipts.checkOnce('r1', 'receipt', 'p2'), true, 'a new file is a new check');
  assert.deepEqual(asked, ['r1', 'r1']);
});

test('a PDF picked in a browser (a blob: address) shows as a PDF, by the type kept when it was picked', () => {
  assert.equal(mt.isPdf('blob:https://x/1', 'application/pdf'), true);
  assert.equal(mt.isPdf('blob:https://x/1', 'image/png'), false);
  assert.equal(mt.isPdf('fam/r1-proof-1.pdf'), true);
  assert.match(readFileSync('app/tools/finances.tsx', 'utf8'), /proofFileType: proof\?\.contentType/);
  assert.match(readFileSync('src/components/ReceiptAttach.tsx', 'utf8'), /type=\{request\.receiptFileType\}/);
});

// December 2 (deep-B c): when the function failed unexpectedly it saved "not checked by AI" but told nobody, so the
// receipt waited for a parent who was never told it was there.
test('money-proof: an unexpected failure still saves "not checked by AI" and tells the parents about the receipt', async () => {
  const f = moneyProofFn({ throwOnHash: true });
  const r = await f.call();
  assert.equal(r.status, 503);
  assert.deepEqual(f.recorded.map((x) => [x.p_check.verdict, x.p_only_if_none]), [['not_checked', true]]);
  assert.deepEqual(f.pushes.map((p) => [p.url, p.body.event, p.body.id]), [['x/functions/v1/notify', 'finance_receipt', '11111111-1111-1111-1111-111111111111']]);
  assert.equal(f.ai(), 0);
});

test('Today: a receipt waiting for a parent, and the asker\'s own receipt, as to-dos (no purpose)', () => {
  const rules = {};
  const p = 'f/r1-1.jpg';
  const waiting = req({ receiptPath: p, receiptSource: 'library', receiptCheck: { verdict: 'looks_ok', reasons: [], path: p } });
  assert.deepEqual(mt.receiptsToLookAt([waiting, req({ id: 'r2' })], 'mom', ['mom', 'dad'], rules).map((r: Row) => r.id), ['r1'], 'owed (nothing sent yet) is the asker\'s to do');
  assert.deepEqual(mt.receiptsToLookAt([waiting], 'jo', ['mom'], rules), [], 'not for someone who doesn\'t decide');
  assert.deepEqual(mt.receiptsToLookAt([{ ...waiting, requesterId: 'mom' }], 'mom', ['mom'], rules), [], 'not on your own request');
  const today = readFileSync('app/(tabs)/index.tsx', 'utf8');
  assert.match(today, /receiptsToLookAt\(state\.financeRequests, me\.id, approverIds, state\.financeRules\)/);
  assert.doesNotMatch(today.slice(today.indexOf('receipt-${req.id}'), today.indexOf("key: 'my-receipt'") + 400), /purpose/);
  for (const lang of ['en', 'es']) {
    const todo = json(`src/locales/${lang}/today.json`).todo;
    for (const k of ['receiptLook', 'receiptLookSub', 'sendReceipt', 'sendReceiptSub', 'receiptWaiting', 'receiptWaitingSub']) assert.ok(todo[k], `${lang} ${k}`);
  }
});

test('checkOnce: a failed call can be made again; a save in flight is never asked about', async () => {
  let ok = false;
  const asked: string[] = [];
  const receipts = loadModule('src/lib/receipts.ts', {
    'expo-image-picker': { UIImagePickerPreferredAssetRepresentationMode: { Compatible: 'c' } }, 'react-native': { Platform: { OS: 'ios' } }, '@/lib/webImagePick': {},
    '@/lib/supabase': { supabase: { functions: { invoke: async (_n: string, o: Row) => (asked.push(o.body.requestId), ok ? { error: null } : { error: { message: 'not found' } }) } } },
  });
  assert.equal(await receipts.checkOnce('r9', 'receipt', 'p'), false);
  ok = true;
  assert.equal(await receipts.checkOnce('r9', 'receipt', 'p'), true, 'asked again after a failure');
  receipts.markSaving('r10', true);
  assert.equal(await receipts.checkOnce('r10', 'proof', 'p'), false);
  receipts.markSaving('r10', false);
  assert.equal(await receipts.checkOnce('r10', 'proof', 'p'), true);
  assert.deepEqual(asked, ['r9', 'r9', 'r10']);
});

test('the re-check runs only on the sender\'s phone with AI on (another phone\'s AI choice never lands on the receipt)', () => {
  const src = readFileSync('app/tools/finances.tsx', 'utf8');
  assert.match(src, /const mine = r\.requesterId === me\.id \|\| \(noAccount\(r\.requesterId\) && r\.loggedBy === me\.id\);/);
  // December 2: with AI off, only a file on this person's own request is asked about. The answer is then "not checked
  // by AI" by their own choice (the server reads the requester's), saved, and the parents are told, instead of the file
  // waiting on a check that never comes. A receipt they sent for someone else still waits for a phone with AI on here
  // (the server saves "not checked by AI" on the ask made right after sending it, see below).
  assert.match(src, /const ask = mine && \(ai\.granted \|\| r\.requesterId === me\.id\);/);
  assert.match(src, /if \(ask && r\.status === 'approved' && r\.receiptOwed && r\.receiptPath/);
  // Round 2 journeys: the bill of a request this person logged is theirs to ask about whatever their AI choice (they
  // sent that file): with AI off the server saves "not checked by AI", as the note under the bill says it will.
  assert.match(src, /const askBill = ask \|\| r\.loggedBy === me\.id;/);
  assert.match(src, /if \(askBill && r\.proofPath/);
  assert.doesNotMatch(src, /const unchecked = mode !== 'synced' \|\| !ai\.granted/);
});

test('a parent\'s decision names the receipt they saw; a new photo that arrived meanwhile says so', async () => {
  const p = 'fam/r1-1.jpg';
  const c = receiptCard(req({ receiptPath: p, receiptSource: 'camera', receiptCheck: { verdict: 'needs_review', reasons: [], path: p } }), 'dad');
  await c.button('Accept receipt').props.onPress();
  assert.equal(c.rpc[0].p_path, p);
  assert.equal(json('src/locales/en/receipts.json').errors.newPhoto, 'A new photo arrived — take a look first.');
  assert.match(readFileSync('src/lib/errors.ts', 'utf8'), /a new photo arrived; take a look first/);
});

test('wording: a receipt waiting is "waiting to be looked at" (a grandparent may have asked); "Looks OK to the AI" shows once', () => {
  assert.equal(json('src/locales/en/easy.json').buttons.receiptWaiting, 'My receipt is waiting to be looked at');
  assert.equal(json('src/locales/en/today.json').todo.receiptWaiting, 'Your receipt is waiting to be looked at');
  const p = 'fam/r1-1.jpg';
  const c = receiptCard(req({ receiptPath: p, receiptSource: 'library', category: 'rent', receiptCheck: { verdict: 'looks_ok', reasons: [], path: p } }), 'dad');
  assert.equal(c.view().find((n) => n.type === 'MoneyFile').props.pill.text, 'Receipt sent');
});

test('a rejoining member who still owes a receipt: the approval card says so', () => {
  const src = readFileSync('src/components/PendingApprovals.tsx', 'utf8');
  assert.match(src, /supabase\.rpc\('money_owed_by_joining', \{ p_family: state\.familyId \}\)/);
  for (const l of ['en', 'es']) assert.ok(json(`src/locales/${l}/finances.json`).lock.rejoinOwed, l);
});

test('web: the "a parent confirms" note shows only to whoever sends it, and only while a receipt is still needed', () => {
  const note = (c: ReturnType<typeof receiptCard>) => c.texts().some((x) => /From a browser a parent confirms the receipt/.test(x));
  const p = 'fam/r1-1.jpg';
  const owed = req();
  const flagged = req({ category: 'food', receiptPath: p, receiptSource: 'camera', receiptCheck: { verdict: 'needs_review', reasons: ['amount_higher'], path: p } });
  // Dana (a parent who didn't ask) may send it while it's owed (she may have paid the vendor), so she sees the note there;
  // under a receipt already sent and flagged, nobody does.
  const danaOwed = receiptCard(owed, 'mom', { os: 'web' });
  assert.equal(note(danaOwed), true);
  assert.ok(receiptCard({ ...owed, category: 'rent' }, 'mom', { os: 'web' }).button('Photo or screenshot'), 'a bill\'s receipt: she can send it from the web');
  assert.ok(receiptCard(owed, 'mom').button('Take photo of receipt'), 'on the phone: the camera');
  assert.ok(danaOwed.button('Confirm paid without a receipt'), 'she still decides');
  assert.equal(note(receiptCard(flagged, 'mom', { os: 'web' })), false);
  assert.equal(receiptCard(flagged, 'mom').button('Take photo of receipt'), undefined, 'no swapping a sent receipt without asking for a new photo');
  // Jordan: owed yes; already sent and flagged, no; a new photo asked for, yes.
  assert.equal(note(receiptCard(owed, 'jo', { os: 'web' })), true);
  assert.equal(note(receiptCard(flagged, 'jo', { os: 'web' })), false);
  assert.equal(note(receiptCard({ ...flagged, receiptRetakeAt: 'x', receiptRetakeBy: 'mom' }, 'jo', { os: 'web' })), true);
});

/* ---------- Final audit (November 26) ---------- */

test('a browser photo for an in-person purchase: the server takes it as web_photo and it never clears by itself', () => {
  assert.deepEqual([...mt.receiptSourcesOn('fuel', true)], ['web_photo']);
  assert.deepEqual([...mt.receiptSourcesOn('rent', true)], ['library', 'file']);
  assert.deepEqual([...mt.receiptSourcesOn('fuel', false)], ['camera']);
  // Not "not taken with the camera" (expected from a browser), but a screen is still flagged.
  assert.deepEqual(check.verdictFrom(reading(), ctx({ source: 'web_photo' })).reasons, []);
  assert.deepEqual(check.verdictFrom(reading({ on_a_screen: true }), ctx({ source: 'web_photo' })).reasons, ['screen_not_paper']);
  const sql = readFileSync('supabase/migrations/20261128000000_money_final.sql', 'utf8');
  assert.match(sql, /receipt_source in \('camera', 'library', 'file', 'web_photo'\)/);
  assert.match(sql, /when new\.receipt_source = 'web_photo' then '\(jpg\|png\|webp\)'/);
  for (const l of ['en', 'es']) {
    assert.ok(json(`src/locales/${l}/finances.json`).sheet.receiptLater.cameraWeb, l);
    assert.ok(json(`src/locales/${l}/receipts.json`).webPhotoNote && json(`src/locales/${l}/receipts.json`).chooseWebPhoto, l);
  }
  assert.match(readFileSync('app/tools/finances.tsx', 'utf8'), /Platform\.OS === 'web' \? 'sheet\.receiptLater\.cameraWeb'/);
});

test('a parent\'s own request isn\'t held by a receipt she logged for someone with no account (as on the server)', () => {
  const members = [{ id: 'mom', userId: 'u1' }, { id: 'sam', userId: 'u4' }, { id: 'gp' }];
  const loggedForGrandpa = req({ id: 'g', requesterId: 'gp', loggedBy: 'mom' });
  const momsOwn = req({ id: 'm', requesterId: 'mom', status: 'pending', receiptOwed: false });
  assert.equal(mt.approvalBlockedBy([loggedForGrandpa, momsOwn], momsOwn, members, ['mom', 'dad'], {}), undefined);
  // Sam (not a parent) is held by what he logged for Grandpa, for his own request too.
  const samLogged = req({ id: 's', requesterId: 'gp', loggedBy: 'sam' });
  const samsOwn = req({ id: 'o', requesterId: 'sam', status: 'pending', receiptOwed: false });
  assert.equal(mt.approvalBlockedBy([samLogged, samsOwn], samsOwn, members, ['mom', 'dad'], {})?.id, 's');
  assert.equal(mt.myMoneyLock([samLogged], 'sam', members, ['mom'], {})?.id, 's');
  assert.equal(mt.myMoneyLock([loggedForGrandpa], 'mom', members, ['mom'], {}), undefined);
});

test('a sibling who owes on what they logged is warned before sending their own request (money screen, Today, Easy Home)', () => {
  const sam = { id: 'sam', name: 'Sam', role: 'sibling', userId: 'u4' };
  const gp = { id: 'gp', name: 'Grandpa', role: 'grandparent' };
  const s = moneyScreen({ familyId: 'fam', members: [...members, sam, gp], financeRules: {}, financeRequests: [req({ id: 'g', requesterId: 'gp', loggedBy: 'sam', decidedAt: '2026-11-20T20:00:00Z' })] }, 'sam');
  assert.ok(s.texts().some((x) => /^Send the receipt for the \$60 fuel from Nov 20 first/.test(x)));
  s.button('New request').props.onPress();
  assert.equal(s.button('Send to family').props.disabled, true);
  assert.match(readFileSync('app/(tabs)/index.tsx', 'utf8'), /const owedReceipt = myMoneyLock\(state\.financeRequests, me\.id, state\.members, approverIds, state\.financeRules\);/);
  assert.match(readFileSync('src/components/EasyHome.tsx', 'utf8'), /const owed = myMoneyLock\(state\.financeRequests, me\.id, state\.members, approverIds, state\.financeRules\);/);
});

test('someone who left is not a member with no account: only they or a parent send their receipt', async () => {
  assert.equal(mt.sendsForThem({ userId: undefined, left: true }), false);
  assert.equal(mt.sendsForThem({ userId: undefined }), true);
  const left = req({ requesterId: 'gone' });
  const c = receiptCard(left, 'jo', {});
  assert.equal(c.button('Take photo of receipt'), undefined, 'Jordan can\'t send it');
  // The function agrees (403 for Sam, sending for someone who left).
  const f = moneyProofFn({ me: 'sam', approver: false, noAccount: true, left: true });
  assert.equal((await f.call()).status, 403);
  assert.match(readFileSync('supabase/migrations/20261128000000_money_final.sql', 'utf8'), /m\.user_id is null and m\.left_at is null/);
});

/* ---------- Round 2 journeys (December 2) ---------- */

test('a parent\'s decision on a receipt is announced to the person whose receipt it is (asked of the server after the decision went through)', async () => {
  const p = 'fam/r1-1.jpg';
  const c = receiptCard(req({ receiptPath: p, receiptCheck: { verdict: 'needs_review', reasons: ['amount_higher'], path: p } }), 'dad');
  await c.button('Accept receipt').props.onPress();
  await c.button('Ask for a new photo').props.onPress();
  assert.deepEqual(c.notified, [['finance_receipt_decision', 'r1'], ['finance_receipt_decision', 'r1']]);
  // Nothing is asked when the server refused the decision, nor in the demo (nothing is sent from it).
  const src = readFileSync('src/components/ReceiptAttach.tsx', 'utf8');
  assert.match(src, /if \(error\) \{[\s\S]{0,260}return void poll\(\{ afterWrite: true \}\);\s*\}[\s\S]{0,500}notifyFamily\('finance_receipt_decision', request\.id\);/);
  const demo = receiptCard(req({ receiptPath: p }), 'dad', { mode: 'demo' });
  await demo.button('Accept receipt').props.onPress();
  assert.deepEqual(demo.notified, []);
});

test('the family\'s only parent can unlock her own receipt (never accept it); not while another parent is there, and never the person in recovery', async () => {
  const p = 'fam/r1-1.jpg';
  const owed = req({ requesterId: 'mom', category: 'rent', receiptPath: p, receiptSource: 'library', receiptCheck: { verdict: 'looks_ok', reasons: [], path: p } });
  // Another parent is in the family: nothing to decide on her own request, as before.
  const two = receiptCard(owed, 'mom');
  assert.equal(two.button('Unlock new requests'), undefined);
  assert.ok(two.texts().some((x) => /A parent looks at it next/.test(x)));
  // She is the only one: an Unlock, with why; never Accept or Ask for a new photo.
  const c = receiptCard(owed, 'mom', { members: ['mom', 'jo', 'sam'] });
  assert.ok(c.texts().includes(c.t('unlockSelfWhy')));
  assert.ok(!c.texts().some((x) => /A parent looks at it next/.test(x)), 'no parent is coming to look at it');
  assert.equal(c.button('Accept receipt'), undefined);
  assert.equal(c.button('Ask for a new photo'), undefined);
  c.button('Unlock new requests').props.onPress();
  assert.ok(c.texts().includes(c.t('unlockSelfConfirm')));
  c.view().find((n) => n.type === 'Field').props.onChangeText('Nobody else can accept it');
  await c.view().find((n) => n.type === 'Button' && n.props.title === 'Unlock new requests' && n.props.kind === 'primary').props.onPress();
  assert.deepEqual(c.rpc.map((r) => [r.name, r.p_action, r.p_note, r.p_path]), [['money_receipt_action', 'unlock', 'Nobody else can accept it', null]]);
  assert.deepEqual(c.notified, [], 'nobody else to tell');
  // Once it no longer holds her (accepted or unlocked), no button.
  const done = receiptCard({ ...owed, receiptWaivedAt: 'x', receiptWaivedBy: 'mom' }, 'mom', { members: ['mom', 'jo', 'sam'] });
  assert.equal(done.button('Unlock new requests'), undefined);
  // The person in recovery standing in as the only approver never unlocks himself.
  const alone = receiptCard(req({ receiptPath: p, receiptSource: 'library' }), 'jo', { members: ['jo'] });
  assert.equal(alone.button('Unlock new requests'), undefined);
  // The server goes by the same rule.
  const sql = readFileSync('supabase/migrations/20261202000600_journey_fixes.sql', 'utf8');
  assert.match(sql, /if me in \(select money_person_rows\(r\.family_id, r\.requester_id\)\) then\s+if p_action is distinct from 'unlock'\s+or exists \(select 1 from family_members m where m\.id = me and m\.role = 'recovery'\)\s+or exists \(select 1 from family_approver_ids\(r\.family_id\) a\(id\)\s+where a\.id not in \(select money_person_rows\(r\.family_id, r\.requester_id\)\)\) then\s+raise exception 'only the person who did not ask can decide on this receipt';/);
  for (const lang of ['en', 'es']) for (const k of ['unlockSelfWhy', 'unlockSelfConfirm']) assert.ok(json(`src/locales/${lang}/receipts.json`)[k], `${lang} ${k}`);
});

test('money-proof: a parent with AI off who sent the file gets it saved as "not checked by AI" (it used to wait on a check that never came)', async () => {
  // She sent a loved one's receipt herself (the storage object is hers): saved as not checked, the parents are told.
  const sent = moneyProofFn({ me: 'mom', approver: true, consent: false, sender: 'u-jo' });
  const r = await sent.call();
  assert.equal(r.status, 200);
  assert.deepEqual(sent.recorded.map((x) => [x.p_check.verdict, x.p_check.reasons]), [['not_checked', ['no_consent']]]);
  assert.equal(sent.ai(), 0, 'nothing goes to the AI');
  assert.deepEqual(sent.pushes.map((x) => x.body.event), ['finance_receipt']);
  // Someone else sent it: her AI choice never lands on their receipt (as before), and nothing is saved.
  for (const o of [{ sender: 'u-someone-else' }, { sender: null }, {}]) {
    const other = moneyProofFn({ me: 'mom', approver: true, consent: false, ...o });
    const out = await other.call();
    assert.equal(out.status, 403, JSON.stringify(o));
    assert.equal(out.body.error, 'ai_consent_required');
    assert.deepEqual(other.recorded, []);
  }
  // The bill of a request she logged: hers by the request itself (no lookup needed).
  const bill = moneyProofFn({ me: 'mom', approver: true, consent: false, proof: true, loggedBy: 'mom' });
  const b = await bill.call({ requestId: '11111111-1111-1111-1111-111111111111', kind: 'proof' });
  assert.equal(b.status, 200);
  assert.deepEqual(bill.recorded.map((x) => [x.p_kind, x.p_check.reasons]), [['proof', ['no_consent']]]);
  assert.ok(!bill.rpcs.includes('money_file_sender'));
  // With AI on nothing changes: the AI reads it.
  const on = moneyProofFn({ me: 'mom', approver: true, sender: 'u-jo' });
  assert.equal((await on.call()).body.check.verdict, 'looks_ok');
  assert.equal(on.ai(), 1);
  // The note under the bill in the request sheet says what now happens.
  assert.match(json('src/locales/en/finances.json').sheet.proof.aiOff, /Parents will see the bill marked “not checked by AI.”/);
  assert.match(readFileSync('supabase/migrations/20261202000600_journey_fixes.sql', 'utf8'), /create or replace function public\.money_file_sender\(p_path text\)[\s\S]*grant execute on function public\.money_file_sender\(text\) to service_role;/);
});

test('demo: seen as the person in recovery there are no money rules to edit and nobody else to ask as', () => {
  const src = readFileSync('app/tools/finances.tsx', 'utf8');
  assert.match(src, /const canEditRules = canManageFamily\(me, state\.members, mode !== 'synced'\);/);
  assert.doesNotMatch(src, /const canEditRules = mode !== 'synced' \|\|/);
  assert.match(src, /const askers = state\.members\.filter\(\(m\) => m\.id === me\.id \|\| \(!m\.left && !approverIds\.includes\(m\.id\) && \(m\.role === 'recovery' \|\| \(mode === 'synced' && !m\.userId\)\)\)\)\.map\(\(m\) => m\.id\);/);
  // The rule itself, with the demo's members (no accounts): a parent may, the person in recovery may not.
  const { canManageFamily } = loadModule('src/lib/scores.ts', new Proxy({}, { has: () => true, get: () => new Proxy({}, { get: () => () => undefined }) }));
  const members = [{ id: 'mom', role: 'parent' }, { id: 'jo', role: 'recovery' }, { id: 'sam', role: 'sibling' }];
  assert.equal(canManageFamily(members[0], members, true), true);
  assert.equal(canManageFamily(members[1], members, true), false);
  assert.equal(canManageFamily(members[2], members, true), false);
});
