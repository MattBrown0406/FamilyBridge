// Removes document files whose rows are already gone. Called only by the database (tidy_after_member_left, through
// call_edge with the shared secret): SQL can delete a document's row but not its stored file. A path a row still
// points to is never removed, whatever was asked for.
import { createClient } from 'npm:@supabase/supabase-js@2';
import { readJson, SMALL_BODY, tooLarge } from '../_shared/body.ts';

/** `<family id>/<file>`: one folder deep, nothing that reads as an address. */
const PATH = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\/[^/\\:]{1,200}$/i;
const CHUNK = 50;

Deno.serve(async (req) => {
  const secret = Deno.env.get('INTERNAL_HOOK_SECRET');
  if (!secret || req.headers.get('x-internal-secret') !== secret) return json({ error: 'unauthorized' }, 401);
  const got = await readJson(req, SMALL_BODY);
  if (!got.ok && got.tooLarge) return tooLarge();
  const asked: unknown = got.ok ? got.value?.paths : null;
  const paths = [...new Set((Array.isArray(asked) ? asked : []).filter((p): p is string => typeof p === 'string' && PATH.test(p) && !p.includes('..')))].slice(0, 500);
  if (!paths.length) return json({ removed: 0 });

  const admin = createClient(Deno.env.get('SUPABASE_URL')!, Deno.env.get('SUPABASE_SERVICE_ROLE_KEY')!);
  let removed = 0;
  for (let i = 0; i < paths.length; i += CHUNK) {
    const chunk = paths.slice(i, i + CHUNK);
    const { data: kept, error } = await admin.from('family_documents').select('path').in('path', chunk);
    if (error) {
      console.error('purge-documents: could not check rows', error.message);
      return json({ error: 'could not check', removed }, 500);
    }
    const inUse = new Set(((kept ?? []) as { path: string }[]).map((r) => r.path));
    const gone = chunk.filter((p) => !inUse.has(p));
    if (!gone.length) continue;
    const { error: removeError } = await admin.storage.from('documents').remove(gone);
    if (removeError) {
      console.error('purge-documents: could not remove', removeError.message);
      return json({ error: 'could not remove', removed }, 500);
    }
    removed += gone.length;
  }
  return json({ removed });
});

function json(data: unknown, status = 200) {
  return new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });
}
