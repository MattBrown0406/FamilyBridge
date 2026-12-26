// Request bodies are read with a byte cap: a declared Content-Length over it is refused before anything is read, and
// a body that turns out bigger stops being read at the cap. Either way the caller answers 413 (tooLarge), instead of
// reading an unbounded body into memory (some functions read it before any sign-in check).

/** The cap for the small JSON functions and the webhooks. */
export const SMALL_BODY = 64 * 1024;

/** The body was over the cap (declared or read). */
export class BodyTooLarge extends Error {
  constructor() {
    super('body too large');
  }
}

/** The body as text, at most `max` bytes; throws BodyTooLarge past that. */
export async function readText(req: Pick<Request, 'headers' | 'body'>, max: number): Promise<string> {
  const declared = Number(req.headers.get('content-length') ?? NaN);
  if (Number.isFinite(declared) && declared > max) throw new BodyTooLarge();
  if (!req.body) return '';
  const reader = req.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > max) {
      await reader.cancel().catch(() => {});
      throw new BodyTooLarge();
    }
    chunks.push(value);
  }
  const all = new Uint8Array(size);
  let at = 0;
  for (const c of chunks) {
    all.set(c, at);
    at += c.byteLength;
  }
  return new TextDecoder().decode(all);
}

/**
 * The body as JSON, at most `max` bytes. `{ ok: false, tooLarge: true }` past the cap (answer tooLarge()); `{ ok: false,
 * tooLarge: false }` when it isn't JSON or couldn't be read (each caller keeps its own answer for that).
 */
// deno-lint-ignore no-explicit-any
export async function readJson(req: Request, max: number): Promise<{ ok: true; value: any } | { ok: false; tooLarge: boolean }> {
  let text: string;
  try {
    text = await readText(req, max);
  } catch (e) {
    return { ok: false, tooLarge: e instanceof BodyTooLarge };
  }
  try {
    return { ok: true, value: JSON.parse(text) };
  } catch {
    return { ok: false, tooLarge: false };
  }
}

/** 413, with the app's "too large" code. */
export function tooLarge(headers: Record<string, string> = {}): Response {
  return new Response(JSON.stringify({ error: 'That request is too large.', code: 'too_large' }), { status: 413, headers: { ...headers, 'Content-Type': 'application/json' } });
}
