// Dedicated transport credential, independent of both projects' database/API keys.
import { createClient } from 'npm:@supabase/supabase-js@2';
import { readJson } from '../_shared/body.ts';
import { timingSafeEqual } from 'node:crypto';

const reply = (status: number) =>
  Response.json({ received: status === 200 }, { status, headers: { 'Cache-Control': 'no-store' } });
Deno.serve(async (req) => {
  if (req.method !== 'POST') return reply(405);
  const secret = Deno.env.get('STARTER_TRANSFER_SECRET');
  if (!secret || secret.length < 32) return reply(503);
  const encoder = new TextEncoder();
  const given = encoder.encode(req.headers.get('x-starter-secret') || '');
  const expected = encoder.encode(secret);
  if (given.length !== expected.length || !timingSafeEqual(given, expected)) return reply(403);
  try {
    const parsed = await readJson(req, 8192);
    if (!parsed.ok) return reply(400);
    const { subject, proof, version } = parsed.value ?? {};
    if (
      typeof subject !== 'string' ||
      !/^[0-9a-f]{64}$/.test(subject) ||
      typeof proof !== 'string' ||
      !/^[0-9a-f]{64}$/.test(proof)
    )
      return reply(403);
    const provider = { p_subject: subject, p_proof: proof };
    if (version === 7) {
      const { nonce, tag, action, payload } = parsed.value;
      if (
        typeof nonce !== 'string' ||
        !/^[a-f0-9]{32}$/.test(nonce) ||
        typeof tag !== 'string' ||
        !/^[a-f0-9]{64}$/.test(tag) ||
        !['status', 'shared', 'invite', 'sent', 'cancel', 'report', 'propose', 'prepare'].includes(action) ||
        !payload ||
        typeof payload !== 'object' ||
        Array.isArray(payload)
      )
        return reply(400);
      const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
        auth: { persistSession: false, autoRefreshToken: false },
      });
      const { data, error } = await db.rpc('rf_care', {
        ...provider,
        p_nonce: nonce,
        p_tag: tag,
        p_action: action,
        p_input: payload,
      });
      if (error || !data) return reply(error ? 503 : 403);
      return Response.json(data, { headers: { 'Cache-Control': 'no-store' } });
    }
    if (version === 5 || version === 6) {
      const { nonce, practice } = parsed.value;
      if (
        typeof nonce !== 'string' ||
        !/^[0-9a-f]{32}$/.test(nonce) ||
        (practice != null && (typeof practice !== 'string' || !/^[A-Z0-9]{8}$/.test(practice)))
      )
        return reply(400);
      const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
        auth: { persistSession: false, autoRefreshToken: false },
      });
      if (version === 6) {
        const { tag, topics } = parsed.value;
        if (
          typeof tag !== 'string' ||
          !/^[a-f0-9]{64}$/.test(tag) ||
          !Array.isArray(topics) ||
          topics.some((t) => typeof t !== 'string')
        )
          return reply(400);
        const { data, error } = await db.rpc('start_rf_group', {
          ...provider,
          p_nonce: nonce,
          p_practice: practice ?? null,
          p_tag: tag,
          p_topics: topics,
        });
        if (error || !data) return reply(error ? 503 : 403);
        return Response.json(data, { headers: { 'Cache-Control': 'no-store' } });
      }
      const { data, error } = await db.rpc('rf_invitation', {
        p_nonce: nonce,
        p_practice: practice ?? null,
        ...provider,
      });
      if (error) return reply(503);
      if (!data) return reply(403);
      return Response.json({ code: data.code }, { headers: { 'Cache-Control': 'no-store' } });
    }
    if (version === 4) {
      const { progress, token, tag } = parsed.value;
      if (
        typeof token !== 'string' ||
        !/^[a-f0-9]{32}$/.test(token) ||
        typeof progress !== 'string' ||
        !['pair', 'read', 'stop'].includes(progress)
      )
        return reply(400);
      const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
        auth: { persistSession: false, autoRefreshToken: false },
      });
      const { data, error } = await db.rpc('rf_bound_progress', {
        p_tag: tag ?? null,
        p_action: progress,
        p_token: token,
        ...provider,
      });
      if (error) return reply(503);
      if (!data) return reply(410);
      return Response.json(data, { headers: { 'Cache-Control': 'no-store' } });
    }
    if (version !== 3) return reply(400);
    const { code, topics } = parsed.value;
    if (
      typeof code !== 'string' ||
      !/^[a-f0-9]{32}$/.test(code) ||
      !Array.isArray(topics) ||
      !topics.every((t) => typeof t === 'string')
    )
      return reply(400);
    const db = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const { data, error } = await db.rpc('receive_family_starter', { p_code: code, p_topics: topics, ...provider });
    if (error) return reply(503);
    return reply(data === true ? 200 : 409);
  } catch {
    return reply(503);
  }
});
