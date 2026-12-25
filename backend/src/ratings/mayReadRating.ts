import { sql, type SQL } from "drizzle-orm";
import { isFriendOf } from "../friends/isFriendOf";

/**
 * Builds a true/false SQL expression: may this user read the comments on the rating `r`? True for the rating's
 * owner and their accepted friends. The SQL twin of `maySeeAll` (friends/access.ts), for queries that check many
 * rows at once; the two must agree. The outer query must name the `ratings` table `r`.
 * @param userId SQL for the user's id, as a uuid: a column, or a cast parameter.
 */
export function mayReadRating(userId: SQL): SQL<boolean> {
  return sql<boolean>`(r.user_id = ${userId} OR ${isFriendOf(userId, sql`r.user_id`)})`;
}
