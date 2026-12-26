// This is a contract for an approved verification service, not a Kipu endpoint.
// Neither a cached chart nor a client's assertion can supply a disclosure decision.
import { createClient } from 'npm:@supabase/supabase-js@2';
import { readJson, readText } from '../_shared/body.ts';
import { sendPush } from '../_shared/push.ts';

const headers = {
  'Access-Control-Allow-Origin': '*',
  'Access-Control-Allow-Headers': 'authorization, x-client-info, apikey, content-type',
  'Access-Control-Allow-Methods': 'POST, OPTIONS',
  'Cache-Control': 'private, no-store',
  'Content-Type': 'application/json',
};
const json = (value: object, status = 200) => new Response(JSON.stringify(value), { status, headers });
const closed = () => json({ available: false });
const uuid = (v: unknown): v is string =>
  typeof v === 'string' && /^[a-f0-9]{8}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{4}-[a-f0-9]{12}$/i.test(v);
const instant = (v: unknown): v is string => {
  if (typeof v !== 'string' || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/.test(v)) return false;
  return Number.isFinite(Date.parse(v)) && new Date(v).toISOString() === v;
};
const codes = {
  attendance: 'attendance_confirmed',
  progress: 'phase_completed',
  tests: 'results_ready',
  appointments: 'appointment_scheduled',
  discharge: 'discharge_planned',
} as const;
type Topic = keyof typeof codes;
type Ticket = { request: string; binding: string; revision: string; topic: Topic };
type Verification =
  | { status: 'denied' | 'unavailable' | 'revoked' }
  | { status: 'verified'; event: string; reviewer: string; code: string; until: string; at?: string };

async function check(ticket: Ticket): Promise<Verification> {
  const unavailable = { status: 'unavailable' } as const;
  try {
    const endpoint = new URL(Deno.env.get('CLINICAL_VERIFIER_URL') ?? '');
    const token = Deno.env.get('CLINICAL_VERIFIER_TOKEN');
    if (
      endpoint.protocol !== 'https:' ||
      endpoint.username ||
      endpoint.password ||
      endpoint.search ||
      endpoint.hash ||
      !token
    )
      return unavailable;
    const response = await fetch(endpoint, {
      method: 'POST',
      redirect: 'error',
      signal: AbortSignal.timeout(5000),
      headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + token, 'Cache-Control': 'no-store' },
      body: JSON.stringify(ticket),
    });
    if (!response.ok) return unavailable;
    const v = JSON.parse(await readText(response, 4096));
    if (
      v?.request !== ticket.request ||
      v.binding !== ticket.binding ||
      v.revision !== ticket.revision ||
      v.topic !== ticket.topic
    )
      return unavailable;
    if (v.status === 'revoked') return { status: 'revoked' };
    if (
      v.status !== 'verified' ||
      v.approved !== true ||
      v.identityVerified !== true ||
      !uuid(v.event) ||
      !uuid(v.reviewer) ||
      !instant(v.until) ||
      Date.parse(v.until) <= Date.now() ||
      v.code !== codes[ticket.topic]
    )
      return { status: 'denied' };
    // Never forward free text, raw values, other fields, participant lists or notes.
    const scheduled = ticket.topic === 'appointments' || ticket.topic === 'discharge';
    if (scheduled && !instant(v.at)) return unavailable;
    return {
      status: 'verified',
      event: v.event,
      reviewer: v.reviewer,
      code: v.code,
      until: v.until,
      at: scheduled ? v.at : undefined,
    };
  } catch {
    return unavailable;
  }
}

async function handle(req: Request) {
  if (req.method === 'OPTIONS') return new Response(null, { headers });
  if (req.method !== 'POST') return json({ available: false }, 405);
  const body = await readJson(req, 1024);
  if (
    !body.ok ||
    !uuid(body.value?.release) ||
    typeof body.value.topic !== 'string' ||
    !Object.hasOwn(codes, body.value.topic)
  )
    return json({ available: false }, 400);
  const { release, topic } = body.value;
  const notify = body.value.notify === true;
  const url = Deno.env.get('SUPABASE_URL')!;
  let user: string;
  if (notify) {
    const hook = Deno.env.get('INTERNAL_HOOK_SECRET');
    if (
      !hook ||
      req.headers.get('x-internal-secret') !== hook ||
      Deno.env.get('CLINICAL_PUSH_ENABLED') !== 'true' ||
      !uuid(body.value.user)
    )
      return closed();
    user = body.value.user;
  } else {
    const bearer = /^Bearer (\S+)$/i.exec(req.headers.get('Authorization') ?? '')?.[1];
    if (!bearer) return json({ available: false }, 401);
    const client = createClient(url, Deno.env.get('SUPABASE_ANON_KEY')!);
    const { data, error } = await client.auth.getUser(bearer);
    if (error || !data?.user || !uuid(data.user.id)) return json({ available: false }, 401);
    user = data.user.id;
  }
  const admin = createClient(url, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
  const start = await admin.rpc('begin_clinical_check', {
    p_release: release,
    p_user: user,
    p_topic: topic,
    p_notify: notify,
  });
  if (
    start.error ||
    !start.data ||
    start.data.topic !== topic ||
    !uuid(start.data.request) ||
    !uuid(start.data.binding) ||
    !uuid(start.data.revision)
  )
    return closed();
  const { request, binding, revision } = start.data;
  const result = await check({ request, binding, revision, topic });
  const verified = result.status === 'verified' ? result : null;
  const finish = await admin.rpc('finish_clinical_check', {
    p_request: request,
    p_result: result.status,
    p_event: verified?.event ?? null,
    p_reviewer: verified?.reviewer ?? null,
    p_code: verified?.code ?? null,
    p_until: verified?.until ?? null,
  });
  if (!verified || finish.error || !finish.data) return closed();
  const end = Math.min(Date.parse(verified.until), Date.parse(finish.data.end));
  if (!Number.isFinite(end) || end <= Date.now()) return closed();
  if (notify) {
    if (finish.data.mode !== 'notification_authorized') return closed();
    const tokens = await admin.from('push_tokens').select('token, locale').eq('user_id', user);
    if (tokens.error || !tokens.data?.length || end <= Date.now()) return closed();
    const sent = await sendPush(
      admin,
      tokens.data.map((r) => ({
        to: r.token,
        title: 'FamilyBridge',
        sound: 'default',
        body:
          r.locale === 'es' ? 'Abre FamilyBridge para ver una actualización.' : 'Open FamilyBridge to see an update.',
      })),
    );
    return json({ sent: sent.sent });
  }
  const { scope } = finish.data;
  if (
    finish.data.mode !== 'disclosed' ||
    !finish.data.notice ||
    scope?.topic !== topic ||
    !scope.purpose ||
    !scope.signer ||
    !scope.provider ||
    scope.recipient !== 'you'
  )
    return closed();
  return json({
    available: true,
    topic,
    code: verified.code,
    at: verified.at,
    notice: finish.data.notice,
    scope,
    end: new Date(end).toISOString(),
    displayMs: Math.min(30000, end - Date.now()),
  });
}
// No request, token, error body or source payload goes to logs.
Deno.serve((req) => handle(req).catch(closed));
