import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadModule } from './helpers/module';

// Anything the Coach says about medication-assisted treatment (MAT) starts with a short note that it doesn't replace
// medical advice from a licensed medical professional. The server adds it (the AI isn't asked to), so it is there
// every time, once, in the person's language, and never in front of an instruction to call 911 or 988.
const mat = loadModule('supabase/functions/_shared/mat.ts', {});
const EN = 'This is not intended to replace medical advice from a licensed medical professional.';
const ES = 'Esto no pretende reemplazar el consejo médico de un profesional médico con licencia.';

test('what counts as being about MAT', () => {
  for (const yes of [
    'Is MAT a good idea?', 'What about medication-assisted treatment?', 'medication assisted treatment', 'He is on Suboxone.',
    'buprenorphine', 'She takes methadone', 'the Vivitrol shot', 'naltrexone for alcohol', 'Antabuse', 'medications for opioid use disorder',
    '¿Qué es el tratamiento asistido con medicamentos?', 'Toma metadona', 'buprenorfina', 'naltrexona', 'el TAM',
  ]) assert.equal(mat.aboutMat(yes), true, yes);
  for (const no of [
    'It does not matter.', 'the yoga mat', 'format', 'How do I set a boundary?', 'His antidepressant makes him tired.',
    'Use Narcan (naloxone) and call 911.', 'también', 'information', 'Matt said so',
  ]) assert.equal(mat.aboutMat(no), false, no);
});

test('the note goes in front when the question or the reply is about MAT, and not otherwise', () => {
  assert.equal(mat.withMatNote('Buprenorphine eases withdrawal.', 'What is it?', 'en'), `${EN}\n\nBuprenorphine eases withdrawal.`);
  assert.equal(mat.withMatNote('It is one option among several.', 'Should he try MAT?', 'en'), `${EN}\n\nIt is one option among several.`);
  assert.equal(mat.withMatNote('Aquí tienes una idea.', '¿Y la metadona?', 'es'), `${ES}\n\nAquí tienes una idea.`);
  assert.equal(mat.withMatNote('Start with one small boundary.', 'How do I set a boundary?', 'en'), 'Start with one small boundary.');
  // No language given: English.
  assert.equal(mat.withMatNote('Methadone is dispensed daily.', 'q'), `${EN}\n\nMethadone is dispensed daily.`);
});

test('a follow-up in a conversation about MAT keeps the note when the answer talks about the medication', () => {
  const earlier = ['Is Suboxone safe?', 'Suboxone is a prescribed medication.'];
  assert.equal(mat.withMatNote('That is a question for the prescriber, who sets the dose.', 'How long should he stay on it?', 'en', earlier), `${EN}\n\nThat is a question for the prescriber, who sets the dose.`);
  // The conversation moved on: no note.
  assert.equal(mat.withMatNote('Try one calm sentence.', 'How do I talk to my sister?', 'en', earlier), 'Try one calm sentence.');
  // Medication talk with no MAT before it: no note.
  assert.equal(mat.withMatNote('Ask the prescriber about the dose.', 'His antidepressant?', 'en', ['hello', 'hi']), 'Ask the prescriber about the dose.');
});

test('the note is never doubled, and comes off an earlier answer', () => {
  assert.equal(mat.withMatNote(`${EN}\n\nMethadone is dispensed daily.`, 'q', 'en'), `${EN}\n\nMethadone is dispensed daily.`);
  assert.equal(mat.withoutMatNote(`${EN}\n\nMethadone is dispensed daily.`), 'Methadone is dispensed daily.');
  assert.equal(mat.withoutMatNote(`Call 911.\n\n${ES}\n\nLa metadona.`), 'Call 911.\n\nLa metadona.');
  assert.equal(mat.withoutMatNote('Nothing to take off.'), 'Nothing to take off.');
});

test('other ways families and the AI say it, and capitals that are only shouting', () => {
  for (const yes of [
    'medically assisted treatment', 'medication‑assisted treatment', 'medication–assisted', 'medication for his opioid addiction',
    'meds for opioid use disorder', 'an opioid treatment program', 'he is on subs', 'they gave her bupe', 'the monthly shot', 'Revia', 'Methadose',
    'tratamiento asistido con medicación', 'medicamentos para el trastorno por consumo de opioides', 'terapia de sustitución', 'IS MAT SAFE?', 'MAT?',
  ]) assert.equal(mat.aboutMat(yes), true, yes);
  for (const no of ['MY SON MAT IS DRINKING', 'I BOUGHT A YOGA MAT TODAY', 'He subs in for the coach.', 'She got a flu shot.', 'previa']) assert.equal(mat.aboutMat(no), false, no);
});

test('the note stays through a run of follow-ups, as long as the answers are still about the medication', () => {
  // Third question in: the turns just before it no longer name a medication, but the last answer carried the note.
  const earlier = ['How long should he stay on it?', 'That is a question for the prescriber, who sets the dose.'];
  const reply = 'Stopping suddenly can be risky. He should plan a slow taper with his prescriber.';
  assert.equal(mat.withMatNote(reply, 'What if he wants to come off it sooner?', 'en', earlier, true), `${EN}\n\n${reply}`);
  assert.equal(mat.withMatNote(reply, 'What if he wants to come off it sooner?', 'en', earlier, false), reply);
  // An answer with none of the old follow-up words.
  const stay = 'Many people stay on it for a year or longer. That is decided with his doctor.';
  assert.equal(mat.withMatNote(stay, 'And after that?', 'en', ['Is Suboxone safe?', 'Suboxone is prescribed.']), `${EN}\n\n${stay}`);
  // The last answer carried the note but the talk has moved on.
  assert.equal(mat.withMatNote('Try one calm sentence.', 'How do I talk to my sister?', 'en', earlier, true), 'Try one calm sentence.');
});

test('a reply that gives 911 or 988 anywhere: the note goes at the end, never above an emergency instruction', () => {
  const end = (reply: string, l = 'en', q = 'He took too much methadone') => assert.equal(mat.withMatNote(reply, q, l), `${reply}\n\n${l === 'es' ? ES : EN}`, reply);
  end('If he cannot be woken, call 911 now and use naloxone.\n\nMethadone overdose can come on slowly.');
  end('I am so sorry, this is frightening.\n\nIf he cannot be woken, call 911 now.\n\nMethadone overdose can come on slowly.');
  end("This sounds like it could be a methadone overdose, and that's an emergency.\n\nCall 911 right now. If you have naloxone (Narcan), give it.\n\nStay with him until help arrives.");
  end("I'm so sorry. This is frightening.\n\nWhat you're describing sounds like an overdose.\n\nHere is what to do:\n\n1. Call 911 now.\n2. Give naloxone.");
  end('Call 9-1-1 right now.\n\nMethadone overdose can come on slowly.');
  end('Call 9‑1‑1 now.\n\nMethadone is slow.');
  end('Call 9 1 1 now.\n\nMethadone is slow.');
  end('Get emergency help now—911—and give naloxone if you have it.\n\nTell them he is on methadone.');
  end("I'm so sorry you're carrying this tonight.\n\nIf he's talking about ending his life, call or text 988 right now and stay with him.\n\nOnce he's safe, let his Suboxone prescriber know.", 'en', 'My son is on Suboxone and said he wants to die');
  end("I'm so sorry you're facing this tonight.\n\nHere's what to do right now:\n\n- Stay with him.\n- Call or text 988 together.\n\nTell his methadone clinic tomorrow.");
  end('**If he is talking about suicide right now:**\n\nCall or text 988 and stay with him.\n\nThe methadone can wait.');
  end('Please call or text 9-8-8 right now. Methadone questions can wait.');
  end('Suboxone (buprenorphine) reduces cravings.\n\nIf he ever talks about ending his life, call or text 988.', 'en', 'Is Suboxone safe?');
  end('Lo siento mucho.\n\nSi está hablando de quitarse la vida, llama o envía un mensaje al 988 ahora mismo.\n\nLuego avisa a quien le receta la buprenorfina.', 'es', '¿Qué hago?');
});

test('every other answer about MAT starts with the note (prices, phone numbers and ranges are not emergency numbers)', () => {
  const first = (reply: string, q = 'Is Suboxone safe?') => assert.equal(mat.withMatNote(reply, q, 'en'), `${EN}\n\n${reply}`, reply);
  first('Suboxone (buprenorphine) reduces cravings.\n\nAsk his prescriber about the dose.');
  first('Sublocade can cost around $1,988 a month without insurance.\n\nMany plans cover it.', 'What does Sublocade cost?');
  first('The clinic is at 555-988-1212.\n\nMethadone is dispensed daily.', 'Where is the methadone clinic?');
  first('Kids ages 9-11 can handle a simple, honest version: Dad takes methadone, a medicine, to stay well.', 'How do I explain methadone to the kids?');
  first('Most people feel it most around days 9–11 of tapering methadone.', 'When is the methadone taper hardest?');
});

test('after a MAT answer, an unrelated question about money gets no note', () => {
  assert.equal(mat.withMatNote('Withdraw the money support gently, with his doctor in the loop.', 'Should I stop paying his rent?', 'en', ['Is MAT good?', 'It can help.'], true), 'Withdraw the money support gently, with his doctor in the loop.');
});

// The coach function itself: the note is on the answer, and an earlier answer goes back to the AI without it.
function coach(reply: string) {
  let handler: (r: Request) => Promise<Response> = async () => new Response('none');
  const env: Record<string, string> = { SUPABASE_URL: 'https://x', SUPABASE_ANON_KEY: 'a', ANTHROPIC_API_KEY: 'k' };
  const from = () => { const q: any = { then: (r: any) => r({ data: [], error: null }) }; for (const m of ['select', 'eq', 'in', 'neq', 'or']) q[m] = () => q; return q; };
  const sb = { auth: { getUser: async () => ({ data: { user: { id: 'u1', user_metadata: { ai_consent_at: 'x' } } } }) }, rpc: async () => ({ data: true, error: null }), from };
  const sent: any[] = [];
  class Anthropic {
    static RateLimitError = class extends Error {}; static APIError = class {};
    messages = { create: async (req: any) => { sent.push(req); return { stop_reason: 'end_turn', content: [{ type: 'text', text: reply }] }; } };
  }
  const plus = { freeLimitReached: () => new Response('x'), plusRequired: () => new Response('x'), refundFreeAi: async () => {}, useFreeAi: async () => ({ status: 'plus' }) };
  loadModule('supabase/functions/coach/index.ts', { 'npm:@anthropic-ai/sdk@0.137.0': { default: Anthropic, __esModule: true }, 'npm:@supabase/supabase-js@2': { createClient: () => sb }, '../_shared/plus.ts': plus },
    { Deno: { env: { get: (k: string) => env[k] }, serve: (h: any) => { handler = h; } }, console: { ...console, error: () => {} } });
  const call = async (body: unknown) => (await handler(new Request('https://x', { method: 'POST', headers: { Authorization: 'Bearer t' }, body: JSON.stringify(body) }))).json();
  return { call, sent };
}

test('coach: an answer about MAT starts with the note; other answers are as the AI wrote them', async () => {
  const a = coach('Naltrexone blocks the effect of opioids.');
  assert.deepEqual(await a.call({ language: 'en', messages: [{ role: 'user', content: 'What is the Vivitrol shot?' }] }), { reply: `${EN}\n\nNaltrexone blocks the effect of opioids.` });
  const b = coach('Pick one boundary you can keep.');
  assert.deepEqual(await b.call({ language: 'en', messages: [{ role: 'user', content: 'Help me with a boundary.' }] }), { reply: 'Pick one boundary you can keep.' });
  // The family's details mention a medication; the question and the answer don't: no note.
  const c = coach('Pick one boundary you can keep.');
  assert.deepEqual(await c.call({ language: 'en', context: 'Our pact: he stays on Suboxone.', messages: [{ role: 'user', content: 'Help me with a boundary.' }] }), { reply: 'Pick one boundary you can keep.' });
  const es = coach('La naltrexona bloquea el efecto.');
  assert.deepEqual(await es.call({ language: 'es', messages: [{ role: 'user', content: '¿Qué es la naltrexona?' }] }), { reply: `${ES}\n\nLa naltrexona bloquea el efecto.` });
});

test('coach: an earlier answer goes back to the AI without the note', async () => {
  const h = coach('That is for the prescriber to decide.');
  const r = await h.call({ language: 'en', messages: [
    { role: 'user', content: 'Is Suboxone safe?' },
    { role: 'assistant', content: `${EN}\n\nSuboxone is a prescribed medication.` },
    { role: 'user', content: 'How long should he take it?' },
  ] });
  assert.deepEqual(r, { reply: `${EN}\n\nThat is for the prescriber to decide.` });
  assert.deepEqual(h.sent[0].messages.map((m: any) => m.content), ['Is Suboxone safe?', 'Suboxone is a prescribed medication.', 'How long should he take it?']);
});

test('coach: a third question in a row about the medication still gets the note', async () => {
  const h = coach('Stopping suddenly can be risky. He should plan a slow taper with his prescriber.');
  const r = await h.call({ language: 'en', messages: [
    { role: 'user', content: 'Is Suboxone safe?' },
    { role: 'assistant', content: `${EN}\n\nSuboxone is a prescribed medication.` },
    { role: 'user', content: 'How long should he stay on it?' },
    { role: 'assistant', content: `${EN}\n\nThat is for the prescriber to decide.` },
    { role: 'user', content: 'What if he wants to come off it sooner?' },
  ] });
  assert.deepEqual(r, { reply: `${EN}\n\nStopping suddenly can be risky. He should plan a slow taper with his prescriber.` });
  // And once the talk moves on, the note stops.
  const moved = coach('Try one calm sentence.');
  const m = await moved.call({ language: 'en', messages: [
    { role: 'user', content: 'How long should he stay on it?' },
    { role: 'assistant', content: `${EN}\n\nThat is for the prescriber to decide.` },
    { role: 'user', content: 'How do I talk to my sister?' },
  ] });
  assert.deepEqual(m, { reply: 'Try one calm sentence.' });
});
