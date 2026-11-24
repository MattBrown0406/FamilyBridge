/**
 * An HTTP response, by shape. Since Expo SDK 56 the native `fetch` is Expo's own (expo/fetch), whose responses act like
 * a `Response` but are not `instanceof Response` (they extend a native class). Checking the class made every server
 * error on iPhone look like "no connection" (Nov 25 audit), so anything that reads a response checks its shape instead.
 */
export function isResponseLike(x: unknown): x is Response {
  if (!x || typeof x !== 'object') return false;
  const r = x as Partial<Response>;
  return typeof r.status === 'number' && typeof r.json === 'function' && typeof r.text === 'function' && !!r.headers;
}
