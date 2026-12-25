import { sql } from "drizzle-orm";
import { isForeignKeyViolation } from "../comments/commentRepository";
import type { Db } from "../db/client";
import { isUniqueViolation } from "../users/userRepository";

/** Result of favoriting: done, the user never rated that meal, or all 3 slots are taken. */
export type AddResult = "ok" | "not_rated" | "full";

/** Maximum number of favorites per user (also enforced by the favorites table). */
export const MAX_FAVORITES = 3;

/**
 * Builds the favorites data-access object. A favorite is a rated meal the user pins to their profile,
 * stored in slot 1-3. Every function is scoped to the given user id, so one user can never read or
 * change another user's favorites.
 * @param db Drizzle handle (injected).
 */
export function createFavoriteRepository(db: Db) {
  return {
    /**
     * Favorites a meal the user has rated, into the lowest free slot. Safe to call twice (the meal
     * keeps its slot). One statement: it looks up the rating, any existing favorite and the free slot,
     * and inserts only when all of that allows it. If two requests grab the same free slot, the
     * database's unique constraint rejects one; we retry, which re-reads the slots. If the rating is being
     * deleted at the same moment, the foreign key to `ratings` rejects the favorite.
     * @returns "ok" (now a favorite), "not_rated" (nothing stored) or "full" (3 favorites already).
     */
    async add(userId: string, mealId: string): Promise<AddResult> {
      for (let attempt = 0; attempt < MAX_FAVORITES; attempt++) {
        try {
          const rows = await db.execute<{ rated: boolean; existing: boolean; has_free: boolean; inserted: boolean }>(sql`
            WITH rated AS (
              SELECT 1 FROM ratings WHERE user_id = ${userId}::uuid AND meal_id = ${mealId}::uuid
            ),
            existing AS (
              SELECT 1 FROM favorites WHERE user_id = ${userId}::uuid AND meal_id = ${mealId}::uuid
            ),
            free AS (
              SELECT s FROM generate_series(1, ${MAX_FAVORITES}) AS s
              WHERE s NOT IN (SELECT slot FROM favorites WHERE user_id = ${userId}::uuid)
              ORDER BY s LIMIT 1
            ),
            ins AS (
              INSERT INTO favorites (user_id, meal_id, slot)
              SELECT ${userId}::uuid, ${mealId}::uuid, (SELECT s FROM free)
              WHERE EXISTS (SELECT 1 FROM rated) AND NOT EXISTS (SELECT 1 FROM existing) AND EXISTS (SELECT 1 FROM free)
              RETURNING id
            )
            SELECT
              EXISTS (SELECT 1 FROM rated) AS rated,
              EXISTS (SELECT 1 FROM existing) AS existing,
              EXISTS (SELECT 1 FROM free) AS has_free,
              EXISTS (SELECT 1 FROM ins) AS inserted
          `);
          const row = rows[0];
          if (!row.rated) return "not_rated";
          return row.existing || row.inserted ? "ok" : "full";
        } catch (err) {
          if (isForeignKeyViolation(err)) return "not_rated"; // the rating was deleted just now
          if (!isUniqueViolation(err)) throw err; // only a lost slot race is retried
        }
      }
      return "full";
    },

    /**
     * Removes a favorite, which frees its slot.
     * @returns true if a favorite was removed, false if it wasn't one of this user's favorites.
     */
    async remove(userId: string, mealId: string): Promise<boolean> {
      const rows = await db.execute(sql`
        DELETE FROM favorites WHERE user_id = ${userId}::uuid AND meal_id = ${mealId}::uuid RETURNING id
      `);
      return rows.length > 0;
    },
  };
}
export type FavoriteRepository = ReturnType<typeof createFavoriteRepository>;
