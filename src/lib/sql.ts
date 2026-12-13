// Tiny, dependency-free SQL builder. It exists for one reason: values can reach a query ONLY as bound parameters ($1, $2 ...).
//
//   sql`SELECT * FROM "User" WHERE "email" = ${email} AND ${cond}`      -> { text: '... = $1 AND ...', values: [email, ...cond.values] }
//
// * Every ${value} becomes a parameter. Nothing is ever concatenated into the SQL text, so user input cannot change the statement (SQL injection).
// * A ${Sql} (another sql`` fragment) is spliced in with its own parameters renumbered, so fragments compose freely.
// * Identifiers / keywords that cannot be parameters (ORDER BY direction, a column picked from a whitelist) go through sql.raw(), which accepts
//   only a strict identifier-like pattern and throws on anything else.
export class Sql {
  constructor(readonly strings: readonly string[], readonly args: readonly unknown[]) {}
  /** Compile to the { text, values } pair that node-postgres executes. */
  toQuery(): { text: string; values: unknown[] } {
    const values: unknown[] = [];
    const walk = (q: Sql): string => {
      let out = q.strings[0];
      q.args.forEach((a, i) => {
        if (a instanceof Sql) out += walk(a);
        else { values.push(a); out += `$${values.length}`; }
        out += q.strings[i + 1];
      });
      return out;
    };
    return { text: walk(this), values };
  }
  get text() { return this.toQuery().text; }
  get values() { return this.toQuery().values; }
}

const tag = (strings: TemplateStringsArray, ...args: unknown[]): Sql => new Sql(strings, args);

const RAW = /^[A-Za-z_][A-Za-z0-9_]*(\.[A-Za-z_][A-Za-z0-9_]*)*( (ASC|DESC)( NULLS (FIRST|LAST))?)?$/;
export const NOTHING = new Sql([""], []);
/** A trusted, static token (column name from a whitelist, ASC / DESC). Anything that is not a plain identifier throws. */
const raw = (s: string): Sql => { if (!RAW.test(s)) throw new Error(`sql.raw: refused "${s.slice(0, 40)}"`); return new Sql([s], []); };
/** Join fragments with a separator: sql.join([a, b], " AND "). The separator is a constant of ours, never user input. */
const join = (parts: Sql[], sep = ", "): Sql => {
  if (!parts.length) return NOTHING;
  const strings: string[] = [""], args: unknown[] = [];
  parts.forEach((p, i) => { if (i) strings[strings.length - 1] += sep; args.push(p); strings.push(""); });
  return new Sql(strings, args);
};
/** `(a AND b AND c)`; an empty list is TRUE, so it can be dropped into any WHERE. */
const and = (parts: (Sql | null | undefined | false)[]): Sql => { const p = parts.filter((x): x is Sql => !!x); return p.length ? tag`(${join(p, " AND ")})` : tag`TRUE`; };
const or = (parts: (Sql | null | undefined | false)[]): Sql => { const p = parts.filter((x): x is Sql => !!x); return p.length ? tag`(${join(p, " OR ")})` : tag`FALSE`; };
/** Integer list for `= ANY(...)`. Non-integers are dropped, so the cast can never fail on hostile input. */
const ints = (xs: readonly number[]): Sql => tag`${xs.filter((n) => Number.isInteger(n))}::int[]`;
const texts = (xs: readonly string[]): Sql => tag`${xs.map(String)}::text[]`;
/** A JSON value for a jsonb column. (An array passed as a plain parameter would become a PostgreSQL array, so JSON always goes through here.) */
const json = (v: unknown): Sql => tag`${JSON.stringify(v ?? null)}::jsonb`;
/** Escape LIKE / ILIKE wildcards in user text (PostgreSQL's default escape character is the backslash). */
const likeEscape = (s: string): string => s.replace(/[\\%_]/g, "\\$&");
const contains = (s: string): string => `%${likeEscape(s)}%`;

export const sql = Object.assign(tag, { raw, join, and, or, ints, texts, json, likeEscape, contains });
