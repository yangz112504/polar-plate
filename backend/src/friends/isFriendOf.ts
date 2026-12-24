import { sql, type AnyColumn, type SQL } from "drizzle-orm";

/**
 * Builds a true/false SQL expression: is the user in `userColumn` an accepted friend of the viewer? For use
 * inside another query, so a list of users needs no extra round trip. Each row costs one primary key lookup.
 * @param viewerId The user who is looking.
 * @param userColumn The outer query's column holding the other user's id.
 */
export function isFriendOf(viewerId: string, userColumn: AnyColumn): SQL<boolean> {
  return sql<boolean>`EXISTS (
    SELECT 1 FROM friendships f
    WHERE f.user_low = LEAST(${viewerId}::uuid, ${userColumn}) AND f.user_high = GREATEST(${viewerId}::uuid, ${userColumn})
      AND f.status = 'accepted')`;
}
