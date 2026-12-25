import { sql, type SQL } from "drizzle-orm";

/**
 * Builds the SQL that turns a time into text without losing anything, e.g. '2026-12-24T12:00:00.123456Z'. A
 * JavaScript Date drops the microseconds, so two things from the same millisecond would look equally old.
 * @param time SQL for a `timestamptz` value.
 */
export function exactTime(time: SQL): SQL {
  return sql`to_char(${time} AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;
}

/**
 * SQL for "now" as text. The database's clock, because `created_at` uses it too, and the server's clock could run
 * a little ahead. Exact, or something created in the same millisecond would look newer than the list it was part of.
 */
export const AS_OF = exactTime(sql`now()`);

/**
 * Builds the SQL for the time until which a user has seen their notifications (`users.notifications_seen_at`, a
 * *watermark*, SystemDesign.md #45). Anything created after it is new.
 * @param userId The user.
 * @returns A subquery to compare `created_at` with; before all times if they never opened the page.
 */
export function seenUntil(userId: string) {
  return sql`(SELECT coalesce(notifications_seen_at, '-infinity') FROM users WHERE id = ${userId}::uuid)`;
}
