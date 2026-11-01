// Tiny in-memory PostgREST stand-in for "a failed read is not an empty one" tests: `fail(table, op, n)` makes the nth
// call of that op on that table resolve with an error (a string return is the error code to answer with).
type Row = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

export function failDb(tables: Record<string, Row[]>, fail: (t: string, op: string, n: number) => boolean | string = () => false) {
  const writes: string[] = [];
  const seen: Record<string, number> = {};
  const from = (t: string) => {
    const f: ((r: Row) => boolean)[] = [];
    let op = 'select';
    let val: Row = {};
    let one = false;
    let strict = false; // single(): no row is an error (PGRST116), as in PostgREST
    let lim = Infinity;
    const q: any = { // eslint-disable-line @typescript-eslint/no-explicit-any
      select: () => q, single: () => ((one = true), (strict = true), q), maybeSingle: () => ((one = true), q),
      eq: (c: string, v: unknown) => (f.push((r) => r[c] === v), q),
      neq: () => q, gte: () => q, gt: () => q, lt: () => q, lte: () => q, or: () => q, not: () => q,
      is: (c: string, v: unknown) => (f.push((r) => (r[c] ?? null) === v), q),
      in: (c: string, vs: unknown[]) => (f.push((r) => vs.includes(r[c])), q),
      order: () => q, limit: (n: number) => ((lim = n), q), range: () => q,
      insert: (v: Row) => ((op = 'insert'), (val = v), q),
      update: (v: Row) => ((op = 'update'), (val = v), q),
      upsert: (v: Row) => ((op = 'upsert'), (val = v), q),
      delete: () => ((op = 'delete'), q),
      throwOnError: () => q,
      then: (res: any, rej?: any) => { // eslint-disable-line @typescript-eslint/no-explicit-any
        try {
          const n = (seen[`${t}.${op}`] = (seen[`${t}.${op}`] ?? 0) + 1);
          const hit = fail(t, op, n);
          if (hit) return res({ data: null, error: { message: 'connection lost', code: typeof hit === 'string' ? hit : '08006' }, count: null });
          tables[t] ??= [];
          if (op === 'insert' || op === 'upsert') {
            const row = { id: `id${tables[t].length + 1}`, created_at: new Date().toISOString(), ...val };
            tables[t].push(row);
            writes.push(`${op} ${t}`);
            return res({ data: one ? row : [row], error: null });
          }
          const m = tables[t].filter((r) => f.every((fn) => fn(r))).slice(0, lim);
          if (strict && op === 'select' && !m.length) return res({ data: null, error: { message: 'no rows', code: 'PGRST116' }, count: null });
          if (op === 'update') { m.forEach((r) => Object.assign(r, val)); writes.push(`update ${t}`); }
          if (op === 'delete') { tables[t] = tables[t].filter((r) => !m.includes(r)); writes.push(`delete ${t}`); }
          return res({ data: one ? m[0] ?? null : m, error: null, count: m.length });
        } catch (e) {
          if (rej) rej(e); else throw e;
        }
      },
    };
    return q;
  };
  return { from, writes };
}
