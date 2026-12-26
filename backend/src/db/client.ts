import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "./schema";

/** Drizzle database handle type used by all repositories. */
export type Db = ReturnType<typeof drizzle<typeof schema>>;

/**
 * Most connections one server opens. Supabase's session pooler allows few in total, and a new release, the old one
 * and a laptop can all be connected at once (SystemDesign.md #62).
 */
const MAX_CONNECTIONS = 5;

/**
 * Turns on *prepared statements* for every query sent through `sql.unsafe`, which is what Drizzle uses. Postgres then
 * remembers each query per connection, so from the second time on it costs one trip instead of two (describe, then
 * run). Drizzle passes `prepare: false` with every query, so a normal driver option can't change it: `prepare: true`
 * has to be set last, here (SystemDesign.md #52).
 *
 * Needs a direct or "session" connection (port 5432). Before switching to Supabase's "transaction" pooler (port
 * 6543), check that it supports prepared statements, or remove this. Queries inside `db.transaction` are not covered.
 * @param sql The postgres-js client. Side effect: its `unsafe` method is replaced.
 */
function rememberQueries(sql: postgres.Sql): void {
  const unsafe = sql.unsafe.bind(sql);
  sql.unsafe = ((query, parameters, options) => unsafe(query, parameters, { ...options, prepare: true })) as typeof sql.unsafe;
}

/**
 * Creates a Drizzle client backed by a postgres-js connection pool.
 * @param url Postgres connection string (Supabase in production, Docker in tests).
 * @returns `db` for queries and `close` to end the pool.
 */
export function createDb(url: string): { db: Db; close: () => Promise<void> } {
  const sql = postgres(url, { max: MAX_CONNECTIONS });
  rememberQueries(sql);
  return { db: drizzle(sql, { schema }), close: () => sql.end() };
}
