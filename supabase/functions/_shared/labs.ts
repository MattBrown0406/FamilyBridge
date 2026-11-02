// Lab adapters: turn each partner lab's result payload into one common shape.
// When a lab's real format is known, add a case here — nothing else needs to change.

export interface LabResult {
  kitCode: string;
  status: 'collected' | 'received' | 'resulted' | 'rejected';
  collectedOn?: string; // YYYY-MM-DD
  /** When the lab resulted it (YYYY-MM-DD): the test's day when no collection time was sent. */
  resultedOn?: string;
  kind?: 'saliva' | 'urine' | 'hair' | 'blood';
  result?: 'negative' | 'positive' | 'dilute' | 'pending';
  substances?: string[];
  observed?: boolean;
  reportUrl?: string;
  note?: string;
  /** Set when the entry can't be read (not an object, or an analyte that isn't one): reported for that kit only. */
  invalid?: string;
}

// Cut text by characters (code points, as Postgres char_length counts them), never through an emoji: a cut by
// UTF-16 units can leave half a surrogate pair, which fails length checks and isn't valid text to send on.
// The raw string is sliced first (n code points are at most 2n code units), so a huge field isn't spread whole.
const cut = (s: string, n: number) => (s.length <= n ? s : Array.from(s.slice(0, 2 * n)).slice(0, n).join(''));
const KNOWN = ['alcohol', 'amphetamines', 'methamphetamine', 'benzodiazepines', 'buprenorphine', 'cocaine', 'fentanyl', 'marijuana', 'methadone', 'opiates', 'oxycodone', 'kratom'];
const ALIASES: Record<string, string> = { thc: 'marijuana', cannabinoids: 'marijuana', amp: 'amphetamines', mamp: 'methamphetamine', bzo: 'benzodiazepines', coc: 'cocaine', bup: 'buprenorphine', mtd: 'methadone', opi: 'opiates', oxy: 'oxycodone', fyl: 'fentanyl', etg: 'alcohol', etoh: 'alcohol' };

export function substanceName(raw: string): string {
  const k = raw.trim().toLowerCase();
  if (ALIASES[k]) return ALIASES[k];
  return KNOWN.find((s) => k.includes(s)) ?? 'other';
}

/** The YYYY-MM-DD a timestamp starts with, when it is a real calendar day; otherwise undefined (not "Sep 22, 20", an
 * epoch number or 2026-02-30). */
function isoDay(v: unknown): string | undefined {
  const d = String(v).slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(d)) return undefined;
  const t = new Date(`${d}T00:00:00Z`);
  return !Number.isNaN(t.getTime()) && t.toISOString().slice(0, 10) === d ? d : undefined;
}

type Json = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

/** A yes/no field as a lab may send it: a boolean, or true/yes/1 and false/no/0 (any case, spaces trimmed).
 * undefined or null is "not sent"; anything else (such as "maybe", 2 or an object) is unreadable, never true. */
function flag(v: unknown): boolean | null | 'bad' {
  if (v === undefined || v === null) return null;
  if (typeof v === 'boolean') return v;
  const t = String(typeof v === 'number' || typeof v === 'string' ? v : '').trim().toLowerCase();
  if (t === 'true' || t === 'yes' || t === '1') return true;
  if (t === 'false' || t === 'no' || t === '0') return false;
  return 'bad';
}

/** FamilyBridge's own documented format (what we give a lab that has no format of its own). */
function generic(p: Json): LabResult[] {
  // One result, { results: [...] }, or a bare array of results.
  const items = Array.isArray(p) ? p : Array.isArray(p.results) ? p.results : [p];
  const isObject = (x: unknown): x is Json => typeof x === 'object' && x !== null && !Array.isArray(x);
  return items.map((r: unknown): LabResult => {
    // One malformed entry is that entry's error, never the whole call's (the other kits are still saved).
    if (!isObject(r)) return { kitCode: '', status: 'resulted', invalid: 'invalid entry' };
    const kitCode = String(r.kit_code ?? r.specimen_id ?? '').toUpperCase().trim();
    // A result whose analytes can't all be read isn't saved at all (a positive could be the unreadable one).
    if (Array.isArray(r.analytes) && !r.analytes.every(isObject)) return { kitCode, status: 'resulted', invalid: 'invalid entry: every analyte must be an object' };
    const analytes = Array.isArray(r.analytes) ? (r.analytes as Json[]) : [];
    // prescribed and observed are read as yes/no; one that can't be read makes the entry invalid (a "false" read as
    // true would turn a positive into a prescribed one, or an unobserved test into an observed one).
    if (analytes.some((a) => flag(a.prescribed) === 'bad')) return { kitCode, status: 'resulted', invalid: 'invalid entry: prescribed must be true or false' };
    const observedFlag = flag(r.observed);
    if (observedFlag === 'bad') return { kitCode, status: 'resulted', invalid: 'invalid entry: observed must be true or false' };
    const prescribed = (a: Json) => flag(a.prescribed) === true;
    // Results are read as the lab may write them (" Positive", "NEGATIVE ").
    const value = (v: unknown) => String(v ?? '').trim().toLowerCase();
    const positives = analytes.filter((a) => value(a.result) === 'positive' && !prescribed(a)).map((a) => substanceName(String(a.name)));
    // With no overall result from the lab: positive when an analyte is (and not prescribed), negative only when every
    // analyte is negative or a prescribed positive. Anything else (pending, inconclusive, no result, no analytes) is
    // pending, which isn't saved as a verified result.
    const settled = (a: Json) => { const v = value(a.result); return v === 'negative' || (v === 'positive' && prescribed(a)); };
    const derived = positives.length ? 'positive' : analytes.length && analytes.every(settled) ? 'negative' : 'pending';
    const overall = r.result == null ? derived : value(r.result);
    // Read as the lab may write them ("Urine", " RESULTED"), before they're checked against the known values.
    const status = String(r.status ?? '').trim().toLowerCase();
    const specimen = String(r.specimen ?? '').trim().toLowerCase();
    return {
      kitCode,
      status: (['collected', 'received', 'resulted', 'rejected'].includes(status) ? status : 'resulted') as LabResult['status'],
      collectedOn: r.collected_at ? isoDay(r.collected_at) : undefined,
      resultedOn: r.resulted_at ? isoDay(r.resulted_at) : undefined,
      kind: (['saliva', 'urine', 'hair', 'blood'].includes(specimen) ? specimen : undefined) as LabResult['kind'],
      result: (['negative', 'positive', 'dilute', 'pending'].includes(overall) ? overall : 'pending') as LabResult['result'],
      // Only when the lab sent analytes: without them a later update says nothing about substances.
      substances: Array.isArray(r.analytes) ? ([...new Set(positives)] as string[]) : undefined,
      // Not sent (missing or null) is undefined: a first result saves the default (not observed), a correction keeps
      // the saved value.
      observed: observedFlag === null ? undefined : observedFlag,
      reportUrl: typeof r.report_url === 'string' && r.report_url.startsWith('https://') ? r.report_url : undefined,
      note: typeof r.note === 'string' ? cut(r.note, 500) : undefined,
    };
  });
}

export function parseLabPayload(slug: string, payload: Json): LabResult[] {
  switch (slug) {
    // case 'acme-labs': return acme(payload);
    default:
      return generic(payload);
  }
}
