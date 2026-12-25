import { sql } from "drizzle-orm";
import { isForeignKeyViolation } from "../comments/commentRepository";
import { parseMentions } from "../comments/parseMentions";
import type { Db } from "../db/client";
import { mayReadRating } from "./mayReadRating";

/** Most top comments returned for one rating (the newest ones, listed oldest first). */
const LIST_LIMIT = 100;
/** Most replies returned per top comment (the newest ones, listed oldest first). */
const REPLY_LIMIT = 50;

/** A comment on a rating, with its author. */
export type RatingComment = {
  id: string;
  /** The top comment this replies to; null for a top comment. */
  parentId: string | null;
  body: string;
  /** ISO 8601 timestamp. */
  createdAt: string;
  authorId: string;
  username: string;
};

/** A top comment with its replies, oldest first. */
export type RatingThread = RatingComment & { replies: RatingComment[] };

/** Raw row shape of the queries below (snake_case, as Postgres names the columns). */
type RawRow = { id: string; parent_id: string | null; body: string; created_at: string | Date; author_id: string; username: string };

/**
 * Converts a raw row into camelCase. The driver may hand the time back as a Date or a string, so it is
 * normalized to an ISO string.
 * @param row One row from a query below.
 */
function toRatingComment(row: RawRow): RatingComment {
  return {
    id: row.id,
    parentId: row.parent_id,
    body: row.body,
    createdAt: new Date(row.created_at).toISOString(),
    authorId: row.author_id,
    username: row.username,
  };
}

/**
 * Builds the data-access object for comments on ratings (Step 14, SystemDesign.md #46). It does NOT check who
 * is asking: the routes do that first, with `maySeeAll`. The two `find` functions give them what they need for it.
 * @param db Drizzle handle (injected).
 */
export function createRatingCommentRepository(db: Db) {
  return {
    /**
     * Finds whose rating this is.
     * @param ratingId The rating.
     * @returns The owner's user id, or null if the rating doesn't exist.
     */
    async findRatingOwner(ratingId: string): Promise<string | null> {
      const rows = await db.execute<{ user_id: string }>(sql`SELECT user_id FROM ratings WHERE id = ${ratingId}::uuid`);
      return rows[0]?.user_id ?? null;
    },

    /**
     * Finds the two people who may delete a comment: its author, and the owner of the rating it is on.
     * @param commentId The comment.
     * @returns Both user ids, or null if the comment doesn't exist.
     */
    async findCommentPeople(commentId: string): Promise<{ authorId: string; ratingOwnerId: string } | null> {
      const rows = await db.execute<{ author_id: string; owner_id: string }>(sql`
        SELECT c.author_id, r.user_id AS owner_id
        FROM rating_comments c JOIN ratings r ON r.id = c.rating_id
        WHERE c.id = ${commentId}::uuid`);
      return rows[0] ? { authorId: rows[0].author_id, ratingOwnerId: rows[0].owner_id } : null;
    },

    /**
     * Lists the newest LIST_LIMIT top comments on a rating, each with its newest REPLY_LIMIT replies. Both are
     * oldest first, so they read like a conversation. One query: `ranked` numbers the top comments, and each
     * thread's replies, from newest to oldest (a window function), so both limits are applied at once.
     * @param ratingId The rating.
     */
    async list(ratingId: string): Promise<RatingThread[]> {
      const rows = await db.execute<RawRow>(sql`
        WITH ranked AS (
          SELECT id, parent_id, body, created_at, author_id,
                 row_number() OVER (PARTITION BY parent_id ORDER BY created_at DESC, id DESC) AS n
          FROM rating_comments
          WHERE rating_id = ${ratingId}::uuid
        )
        SELECT r.id, r.parent_id, r.body, r.created_at, r.author_id, u.username
        FROM ranked r JOIN users u ON u.id = r.author_id
        WHERE r.n <= CASE WHEN r.parent_id IS NULL THEN ${LIST_LIMIT}::int ELSE ${REPLY_LIMIT}::int END
        ORDER BY r.created_at, r.id`);
      const comments = rows.map(toRatingComment);
      // A Map keeps insertion order, so the threads stay oldest first.
      const threads = new Map<string, RatingThread>();
      for (const c of comments) if (c.parentId === null) threads.set(c.id, { ...c, replies: [] });
      // Replies to a top comment beyond the limit find no thread and are left out.
      for (const c of comments) if (c.parentId !== null) threads.get(c.parentId)?.replies.push(c);
      return [...threads.values()];
    },

    /**
     * Lists everyone who may read the comments on a user's ratings: that user and their accepted friends. Only
     * these people can be tagged. Must agree with `maySeeAll` in friends/access.ts.
     * @param ownerId The ratings' owner.
     * @returns Ids and usernames, A-Z.
     */
    async listReaders(ownerId: string): Promise<{ id: string; username: string }[]> {
      const rows = await db.execute<{ id: string; username: string }>(sql`
        SELECT id, username FROM users
        WHERE id = ${ownerId}::uuid OR id IN (
          SELECT CASE WHEN user_low = ${ownerId}::uuid THEN user_high ELSE user_low END
          FROM friendships
          WHERE (user_low = ${ownerId}::uuid OR user_high = ${ownerId}::uuid) AND status = 'accepted')
        ORDER BY lower(username), username`);
      return rows.map(({ id, username }) => ({ id, username }));
    },

    /**
     * Saves a comment or reply together with its messages (`notifications`), and reads back its author's name. All
     * in one statement: one round trip, and neither can exist without the other (as in comments/postComment.ts).
     * A reply to a reply is saved under that reply's top comment, so threads never get deeper than one level.
     *
     * One message each for the top comment's author ('reply'), whoever is tagged ('mention') and the rating's
     * owner ('comment'); with several reasons, the first of these counts. Never for the comment's own author, nor
     * for anyone who can't read the thread.
     * @param input.body The text (validated by the caller).
     * @param input.parentId The comment being answered, or null for a top comment.
     * @returns The saved comment, or null if the parent isn't on this rating, or the rating or parent was
     *   deleted in the meantime.
     */
    async add(input: { ratingId: string; authorId: string; body: string; parentId: string | null }): Promise<RatingComment | null> {
      const names = sql.join(parseMentions(input.body).map((name) => sql`${name}`), sql`, `);
      try {
        const rows = await db.execute<RawRow>(sql`
          WITH parent AS (
            SELECT top.id, top.author_id
            FROM rating_comments p JOIN rating_comments top ON top.id = coalesce(p.parent_id, p.id)
            WHERE p.id = ${input.parentId}::uuid AND p.rating_id = ${input.ratingId}::uuid
          ),
          c AS (
            INSERT INTO rating_comments (rating_id, author_id, body, parent_id)
            SELECT ${input.ratingId}::uuid, ${input.authorId}::uuid, ${input.body}, (SELECT id FROM parent)
            WHERE ${input.parentId}::uuid IS NULL OR EXISTS (SELECT 1 FROM parent)
            RETURNING id, parent_id, body, created_at, author_id
          ),
          -- Everyone with a reason to hear about it; a lower rank is a more personal reason.
          wanted AS (
            SELECT author_id AS user_id, 'reply' AS kind, 1 AS rank FROM parent
            UNION ALL
            SELECT id, 'mention', 2 FROM users WHERE username = ANY(ARRAY[${names}]::text[])
            UNION ALL
            SELECT user_id, 'comment', 3 FROM ratings WHERE id = ${input.ratingId}::uuid
          ),
          -- DISTINCT ON keeps each person's first row, so the one with the lowest rank.
          n AS (
            INSERT INTO notifications (recipient_id, rating_comment_id, kind)
            SELECT DISTINCT ON (w.user_id) w.user_id, c.id, w.kind
            FROM c CROSS JOIN wanted w JOIN ratings r ON r.id = ${input.ratingId}::uuid
            WHERE w.user_id <> c.author_id AND ${mayReadRating(sql`w.user_id`)}
            ORDER BY w.user_id, w.rank
          )
          SELECT c.*, u.username FROM c JOIN users u ON u.id = c.author_id`);
        return rows[0] ? toRatingComment(rows[0]) : null;
      } catch (error) {
        if (isForeignKeyViolation(error)) return null;
        throw error;
      }
    },

    /**
     * Deletes a comment, and its replies with it (cascade). The caller must have checked that the user may.
     * @returns True if it was deleted; false if it was already gone.
     */
    async remove(commentId: string): Promise<boolean> {
      const rows = await db.execute(sql`DELETE FROM rating_comments WHERE id = ${commentId}::uuid RETURNING 1`);
      return rows.length > 0;
    },
  };
}
export type RatingCommentRepository = ReturnType<typeof createRatingCommentRepository>;
