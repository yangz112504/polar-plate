import { and, asc, desc, eq, sql } from "drizzle-orm";
import type { Db } from "../db/client";
import { favorites, meals, ratings, users, type MenuCategory } from "../db/schema";
import { isFriendOf } from "../friends/isFriendOf";
import type { MealRef } from "../meals/mealIdOf";

/** Thrown when a score isn't 0.5–5.0 in 0.5 steps. */
export class InvalidScoreError extends Error {
  constructor(score: number) {
    super(`Invalid score ${score}: must be 0.5-5.0 in steps of 0.5`);
    this.name = "InvalidScoreError";
  }
}

/** Returns true for 0.5, 1, 1.5 ... 5. The DB CHECK constraint enforces the same rule. */
function isValidScore(score: number): boolean {
  return score >= 0.5 && score <= 5 && Number.isInteger(score * 2);
}

/** How to order, and which slice of, a user's rating history. */
export type HistoryOptions = { sort: "newest" | "oldest" | "highest" | "lowest"; limit: number; offset: number; withNotes?: boolean };

/** One row of a user's rating history. */
export type HistoryEntry = {
  ratingId: string;
  mealId: string;
  serviceDate: string;
  hall: string;
  mealType: string;
  items: MenuCategory[] | null;
  score: number;
  ratedAt: Date;
  isFavorite: boolean;
  /** How many comments the rating has. */
  commentCount: number;
  /** The owner's private note. Missing unless it was asked for with `withNotes`. */
  note?: string | null;
};

/**
 * What every history entry is read from. The private note is left out on purpose: a query must add it itself, so
 * one that forgets about notes can't leak them (*secure by default*).
 */
const entryColumns = {
  ratingId: ratings.id,
  mealId: meals.id,
  serviceDate: meals.serviceDate,
  hall: meals.hall,
  mealType: meals.mealType,
  items: meals.items,
  score: ratings.score,
  ratedAt: ratings.updatedAt,
  slot: favorites.slot,
  // A subquery and not a join: a join would repeat the rating once per comment.
  commentCount: sql<number>`(SELECT count(*)::int FROM rating_comments c WHERE c.rating_id = ${ratings.id})`,
};
/** One row read with `entryColumns`. */
type EntryRow = Omit<HistoryEntry, "score" | "isFavorite" | "note"> & { score: string; slot: number | null };

/**
 * Turns a row into a history entry: the score as a number, and "is a favorite" instead of the slot. Fields are
 * named one by one, so anything else on the row (like a note) is not passed on.
 * @param r One row read with `entryColumns`.
 */
function toEntry(r: EntryRow): HistoryEntry {
  return {
    ratingId: r.ratingId,
    mealId: r.mealId,
    serviceDate: r.serviceDate,
    hall: r.hall,
    mealType: r.mealType,
    items: r.items,
    score: Number(r.score),
    ratedAt: r.ratedAt,
    isFavorite: r.slot !== null,
    commentCount: r.commentCount,
  };
}

/**
 * Builds the rating data-access object.
 * @param db Drizzle handle (injected).
 */
export function createRatingRepository(db: Db) {
  return {
    /**
     * Lists one user's ratings with the meal they were for and whether each is a favorite.
     * Always scoped to `userId`. Runs two statements (the page, and the full count) at the same time.
     * Favorites come first (in slot order), then the rest in the chosen order; ties are broken by meal day
     * then rating time, so pages stay stable.
     * @param opts.sort "newest" or "oldest" (by meal day), "highest" or "lowest" score.
     * @param opts.limit Page size. @param opts.offset Rows to skip.
     * @param opts.withNotes True adds the private notes. Off unless asked for, so a route that forgets about
     *   notes can't leak them. Only for the owner's own history (SystemDesign.md #46).
     * @returns The page of entries (score as a number) and `total`, the user's full rating count.
     */
    async listUserHistory(userId: string, opts: HistoryOptions): Promise<{ entries: HistoryEntry[]; total: number }> {
      // Favorites always come first (by slot; ascending puts the NULLs of non-favorites last), so they
      // show on page 1 only. Then the chosen sort, with ties broken by meal day then rating time.
      const order = [
        asc(favorites.slot),
        ...{
          newest: [desc(meals.serviceDate), desc(ratings.updatedAt)],
          oldest: [asc(meals.serviceDate), asc(ratings.updatedAt)],
          highest: [desc(ratings.score), desc(meals.serviceDate), desc(ratings.updatedAt)],
          lowest: [asc(ratings.score), desc(meals.serviceDate), desc(ratings.updatedAt)],
        }[opts.sort],
      ];
      const [rows, [{ total }]] = await Promise.all([
        db
          .select({ ...entryColumns, note: ratings.note })
          .from(ratings)
          .innerJoin(meals, eq(ratings.mealId, meals.id))
          .leftJoin(favorites, and(eq(favorites.mealId, ratings.mealId), eq(favorites.userId, userId)))
          .where(eq(ratings.userId, userId))
          .orderBy(...order)
          .limit(opts.limit)
          .offset(opts.offset),
        db.select({ total: sql<number>`count(*)::int` }).from(ratings).where(eq(ratings.userId, userId)),
      ]);
      return {
        entries: rows.map((r) => ({ ...toEntry(r), ...(opts.withNotes ? { note: r.note } : {}) })),
        total,
      };
    },
    /**
     * Finds one rating with its meal and owner, for the page a notification opens. Never includes the private
     * note. It does NOT check who is asking: the caller must do that first.
     * @param ratingId The rating.
     * @returns The owner and the entry (as in the history), or null if the rating doesn't exist.
     */
    async findEntry(ratingId: string): Promise<{ owner: { id: string; username: string }; entry: HistoryEntry } | null> {
      const [row] = await db
        .select({ ...entryColumns, ownerId: users.id, ownerName: users.username })
        .from(ratings)
        .innerJoin(meals, eq(ratings.mealId, meals.id))
        .innerJoin(users, eq(ratings.userId, users.id))
        .leftJoin(favorites, and(eq(favorites.mealId, ratings.mealId), eq(favorites.userId, ratings.userId)))
        .where(eq(ratings.id, ratingId));
      return row ? { owner: { id: row.ownerId, username: row.ownerName }, entry: toEntry(row) } : null;
    },
    /**
     * Saves the user's rating for a meal and returns the meal's new average and count, all in ONE SQL
     * statement (one database round trip). Chosen for speed over readability; see SystemDesign.md #27.
     * Creates the meal row if it doesn't exist yet. Re-rating replaces the user's earlier score.
     * @param input.serviceDate 'YYYY-MM-DD' from dayKey().
     * @param input.score Must be 0.5-5.0 in 0.5 steps.
     * @returns The meal id, whether the rating row was newly created, and the average and number of
     *   ratings INCLUDING this one. A rating saved by someone else at the exact same instant may be
     *   missing from the average (it shows up on the next read).
     * @throws InvalidScoreError if the score is invalid (checked before touching the database).
     */
    async rateMeal(input: {
      userId: string;
      serviceDate: string;
      hall: string;
      mealType: string;
      score: number;
    }): Promise<{ mealId: string; created: boolean; average: number; count: number }> {
      if (!isValidScore(input.score)) throw new InvalidScoreError(input.score);
      const score = input.score.toFixed(1); // numeric columns take strings

      /*
       * WHAT THIS STATEMENT DOES (it is one SQL statement made of three named steps, written as a
       * "WITH" query, also called a (Common Table Expression) CTE; the database runs them together in a single round trip):
       *
       *   step m: INSERT INTO meals ... ON CONFLICT DO UPDATE
       *           Find the meal row for (date, hall, meal type), creating it if missing, and return its id.
       *           The DO UPDATE only sets service_date to its own value (a no-op that changes nothing).
       *           It is there because DO NOTHING returns no row when the meal already exists, and we
       *           need the id either way. The menu in `items` is never touched.
       *
       *   step r: INSERT INTO ratings ... ON CONFLICT DO UPDATE
       *           Save this user's score for that meal, or replace their old score if they already rated.
       *           `xmax = 0` is true only for a brand-new row, which tells us "created" vs "updated".
       *
       *   step o: SELECT count(*), sum(score) FROM ratings WHERE meal = m AND user <> this user
       *           Add up everyone ELSE's ratings for this meal. All steps of one statement see the same
       *           snapshot of the table, so step o cannot see the row step r just wrote. That is why we
       *           leave this user out here and add their new score in the final SELECT below.
       *
       *   final SELECT: average = (others' total + new score) / (others' count + 1), count = others + 1.
       *
       * The same work done the readable way takes 3 to 4 separate queries (find meal, create meal,
       * save rating, read average), each a network round trip to the database.
       * The UNIQUE keys on meals and ratings still decide any race, so this stays atomic.
       */
      const rows = await db.execute<{ meal_id: string; created: boolean; average: string; count: number }>(sql`
        WITH m AS (
          INSERT INTO meals (service_date, hall, meal_type)
          VALUES (${input.serviceDate}::date, ${input.hall}, ${input.mealType})
          ON CONFLICT (service_date, hall, meal_type) DO UPDATE SET service_date = EXCLUDED.service_date
          RETURNING id
        ),
        r AS (
          INSERT INTO ratings (user_id, meal_id, score)
          SELECT ${input.userId}::uuid, m.id, ${score}::numeric FROM m
          ON CONFLICT (user_id, meal_id) DO UPDATE SET score = EXCLUDED.score, updated_at = now()
          RETURNING meal_id, (xmax = 0) AS created
        ),
        o AS (
          SELECT count(*)::int AS n, coalesce(sum(score), 0) AS total
          FROM ratings
          WHERE meal_id = (SELECT id FROM m) AND user_id <> ${input.userId}::uuid
        )
        SELECT r.meal_id, r.created, (o.total + ${score}::numeric) / (o.n + 1) AS average, o.n + 1 AS count
        FROM r, o
      `);
      const row = rows[0];
      return { mealId: row.meal_id, created: row.created, average: Number(row.average), count: Number(row.count) };
    },
    /**
     * Saves, replaces or removes the private note on the user's rating. Leaves `updated_at` alone: that is the
     * rating time, which the history sorts by. Only ever touches this user's rows.
     * @param userId The logged-in user (from the token, never from the request).
     * @param mealId The rated meal.
     * @param note The new note (validated by the caller), or null for none.
     * @returns true if saved, false if the user has no rating for that meal.
     */
    async setNote(userId: string, mealId: string, note: string | null): Promise<boolean> {
      const rows = await db
        .update(ratings)
        .set({ note })
        .where(and(eq(ratings.userId, userId), eq(ratings.mealId, mealId)))
        .returning({ id: ratings.id });
      return rows.length > 0;
    },
    /**
     * Deletes the user's rating for a meal. The database deletes their favorite for it too (`favorites_rating_fk`,
     * cascade), because a favorite only makes sense for a rated meal. The meal's average and count change because they are computed
     * from the ratings table. Only ever touches this user's rows.
     * @param userId The logged-in user (from the token, never from the request).
     * @param mealId The meal whose rating to delete.
     * @returns true if a rating was deleted, false if the user had no rating for that meal.
     */
    async deleteRating(userId: string, mealId: string): Promise<boolean> {
      const rows = await db.execute(sql`
        DELETE FROM ratings WHERE user_id = ${userId}::uuid AND meal_id = ${mealId}::uuid RETURNING 1`);
      return rows.length > 0;
    },
    /**
     * Lists the days a user has rated something, for streaks. A day is the meal's service date (the day
     * it was served), the same rule as the weekly stats; ratings are only accepted for today's meals,
     * so this is also the day the rating was given. Served by the (user_id, meal_id) unique index.
     * @param userId The logged-in user (from the token, never from the request).
     * @returns Each rated day once, as 'YYYY-MM-DD', in no particular order (computeStreak sorts).
     */
    async listRatedDays(userId: string): Promise<string[]> {
      const rows = await db
        .selectDistinct({ day: meals.serviceDate })
        .from(ratings)
        .innerJoin(meals, eq(ratings.mealId, meals.id))
        .where(eq(ratings.userId, userId));
      return rows.map((r) => r.day);
    },
    /**
     * Counts a user's ratings, for the number on their profile page.
     * @param userId The profile's owner.
     * @returns How many meals they have rated (changing a rating doesn't add one).
     */
    async countUserRatings(userId: string): Promise<number> {
      const [{ total }] = await db.select({ total: sql<number>`count(*)::int` }).from(ratings).where(eq(ratings.userId, userId));
      return total;
    },
    /**
     * Finds one user's rating of a meal.
     * @param userId The rater.
     * @param mealId The meal: its id, or `mealIdOf(...)` to look it up in the same query.
     * @returns The user's score as a number, or null if they haven't rated (or the meal doesn't exist).
     */
    async findUserRating(userId: string, mealId: MealRef): Promise<number | null> {
      const rows = await db
        .select({ score: ratings.score })
        .from(ratings)
        .where(sql`${ratings.userId} = ${userId} AND ${ratings.mealId} = ${mealId}`);
      return rows[0] ? Number(rows[0].score) : null;
    },
    /**
     * Computes a meal's average and number of ratings.
     * @param mealId The meal: its id, or `mealIdOf(...)` to look it up in the same query.
     * @returns The average (null if unrated) and the count; null and 0 also when the meal doesn't exist.
     */
    async getMealStats(mealId: MealRef): Promise<{ average: number | null; count: number }> {
      const [row] = await db
        .select({ average: sql<string | null>`avg(${ratings.score})`, count: sql<number>`count(*)::int` })
        .from(ratings)
        .where(eq(ratings.mealId, mealId));
      return { average: row.average === null ? null : Number(row.average), count: row.count };
    },
    /**
     * Lists everyone's rating for one meal, for the "All ratings" list.
     * @param mealId The meal: its id, or `mealIdOf(...)` to look it up in the same query.
     * @param viewerId Who is looking, to mark their friends.
     * @returns Each rating's id, rater id and username, score, and whether the rater is an accepted friend of
     *          the viewer; highest score first.
     */
    async listRatingsForMeal(
      mealId: MealRef,
      viewerId: string,
    ): Promise<{ id: string; userId: string; username: string; score: number; isFriend: boolean }[]> {
      const rows = await db
        .select({ id: ratings.id, userId: ratings.userId, username: users.username, score: ratings.score, isFriend: isFriendOf(viewerId, ratings.userId) })
        .from(ratings)
        .innerJoin(users, eq(ratings.userId, users.id))
        .where(eq(ratings.mealId, mealId))
        .orderBy(desc(ratings.score));
      return rows.map((r) => ({ id: r.id, userId: r.userId, username: r.username, score: Number(r.score), isFriend: r.isFriend }));
    },
  };
}
export type RatingRepository = ReturnType<typeof createRatingRepository>;
