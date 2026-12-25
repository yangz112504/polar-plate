import { sql } from "drizzle-orm";

/**
 * SQL for "now" as text, e.g. '2026-12-24T12:00:00.123456Z'. The database's clock, because `created_at` uses it
 * too, and the server's clock could run a little ahead. Text, because a JavaScript Date drops the microseconds, and
 * something created in the same millisecond would then look newer than the list it was part of.
 */
export const AS_OF = sql`to_char(now() AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.US"Z"')`;

/**
 * Builds the SQL for the time until which a user has seen their notifications (`users.notifications_seen_at`, a
 * *watermark*, SystemDesign.md #45). Anything created after it is new.
 * @param userId The user.
 * @returns A subquery to compare `created_at` with; before all times if they never opened the page.
 */
export function seenUntil(userId: string) {
  return sql`(SELECT coalesce(notifications_seen_at, '-infinity') FROM users WHERE id = ${userId}::uuid)`;
}
