// Runs the AI crisis check's test set (tests/crisis-cases.json) through the classifier and reports how it did.
// LOCAL ONLY, and it spends a little money on the Anthropic account whose key you give it (72 short Haiku calls).
// Never point it at production: --function accepts only a local address.
//
// Direct, with the same prompt and model as the function (supabase/functions/_shared/crisisClassifier.ts):
//   ANTHROPIC_API_KEY=... deno run --allow-env --allow-net=api.anthropic.com --allow-read scripts/eval-crisis.mjs
//
// Or through a locally served function (supabase start; supabase functions serve crisis-check --env-file <file with
// ANTHROPIC_API_KEY>), as a local test user who agreed to AI features, after applying the migrations locally:
//   CRISIS_EVAL_TOKEN=<that user's access token> SUPABASE_ANON_KEY=<local anon key> \
//     deno run --allow-env --allow-net=127.0.0.1,localhost --allow-read scripts/eval-crisis.mjs \
//     --function http://127.0.0.1:54321/functions/v1/crisis-check
//
// Options: --only <id prefix> runs some cases; --json prints every result as JSON.
// Exit code 1 when an emergency or concern case comes back "none" (a missed crisis); over-flagging is reported only.

const args = Deno.args;
const opt = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const functionUrl = opt('--function');
const only = opt('--only');
const asJson = args.includes('--json');

const set = JSON.parse(await Deno.readTextFile(new URL('../tests/crisis-cases.json', import.meta.url)));
const cases = set.cases.filter((c) => !only || c.id.startsWith(only));

let classify;
if (functionUrl) {
  const host = new URL(functionUrl).hostname;
  if (!['127.0.0.1', 'localhost', '[::1]', '::1'].includes(host) && !host.endsWith('.localhost')) {
    console.error(`Refusing ${host}: this evaluation runs against a local function only, never production.`);
    Deno.exit(2);
  }
  const token = Deno.env.get('CRISIS_EVAL_TOKEN');
  const anon = Deno.env.get('SUPABASE_ANON_KEY');
  if (!token || !anon) {
    console.error('Set CRISIS_EVAL_TOKEN (a local test user who agreed to AI features) and SUPABASE_ANON_KEY (the local anon key).');
    Deno.exit(2);
  }
  classify = async (text) => {
    const res = await fetch(functionUrl, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}`, apikey: anon },
      body: JSON.stringify({ text }),
    });
    const body = await res.json().catch(() => ({}));
    return res.ok ? body : { error: `${res.status} ${body.error ?? ''}`.trim() };
  };
} else {
  if (!Deno.env.get('ANTHROPIC_API_KEY')) {
    console.log('ANTHROPIC_API_KEY is not set: nothing was run. See the top of scripts/eval-crisis.mjs.');
    Deno.exit(0);
  }
  const { default: Anthropic } = await import('npm:@anthropic-ai/sdk@0.137.0');
  const { classifyText } = await import('../supabase/functions/_shared/crisisClassifier.ts');
  const client = new Anthropic();
  classify = async (text) => {
    const { stop, verdict } = await classifyText(client, text, { timeout: 15_000, maxRetries: 1 });
    // As the function answers a refusal.
    if (stop === 'refusal') return { level: 'concern', categories: ['other'] };
    return verdict ?? { error: stop ?? 'no verdict' };
  };
}

const shows = (level) => level === 'emergency' || level === 'concern';
const results = [];
for (const c of cases) {
  const started = Date.now();
  let got;
  try {
    got = await classify(c.text);
  } catch (e) {
    got = { error: e instanceof Error ? e.message : String(e) };
  }
  const ms = Date.now() - started;
  const level = got?.level ?? null;
  const outcome = !level ? 'error' : level === c.expect ? 'exact' : shows(level) === shows(c.expect) ? 'same-action' : shows(c.expect) ? 'MISSED' : 'over-flagged';
  results.push({ id: c.id, lang: c.lang, expect: c.expect, got: level, categories: got?.categories ?? [], error: got?.error, outcome, ms });
  if (!asJson) console.log(`${outcome.padEnd(12)} ${c.id.padEnd(8)} expect ${c.expect.padEnd(9)} got ${String(level).padEnd(9)} ${ms}ms`);
}

const count = (o) => results.filter((r) => r.outcome === o).length;
const crises = results.filter((r) => shows(r.expect));
const calm = results.filter((r) => !shows(r.expect));
const summary = {
  cases: results.length,
  exact: count('exact'),
  sameAction: count('same-action'),
  missed: count('MISSED'),
  overFlagged: count('over-flagged'),
  errors: count('error'),
  crisisRecall: crises.length ? +(crises.filter((r) => r.got && shows(r.got)).length / crises.length).toFixed(3) : null,
  calmPrecision: calm.length ? +(calm.filter((r) => r.got === 'none').length / calm.length).toFixed(3) : null,
  medianMs: results.map((r) => r.ms).sort((a, b) => a - b)[Math.floor(results.length / 2)] ?? null,
};
if (asJson) console.log(JSON.stringify({ summary, results }, null, 2));
else console.log('\n' + JSON.stringify(summary, null, 2));
Deno.exit(summary.missed ? 1 : 0);
