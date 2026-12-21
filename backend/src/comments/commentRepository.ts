import { sql } from "drizzle-orm";
import type { Db } from "../db/client";

/** Most comments returned for one meal (newest first). Pagination can come when a meal gets this many. */
export const COMMENT_LIST_LIMIT = 100;

/** A vote as stored: +1 (up) or -1 (down). "No vote" is 0 in API responses but never stored. */
export type VoteValue = 1 | -1;

/** A comment with its vote counts, seen by one viewer (`myVote` is that viewer's own vote, 0 if none). */
export type CommentRow = {
  id: string;
  body: string;
  /** ISO 8601 timestamp. */
  createdAt: string;
  authorId: string;
  username: string;
  upvotes: number;
  downvotes: number;
  myVote: VoteValue | 0;
};

/** The vote counts of one comment plus the viewer's own vote; what a vote request returns. */
export type VoteSummary = { upvotes: number; downvotes: number; myVote: VoteValue | 0 };

/** Postgres error code for "foreign key violation" (here: the comment being voted on does not exist). */
const FOREIGN_KEY_VIOLATION = "23503";

/**
 * True if a database error is a foreign key violation. Drizzle may wrap the driver's error, so the
 * code is checked on the error and on its `cause` (same approach as `isUniqueViolation`).
 * @param error Anything thrown by a query.
 */
function isForeignKeyViolation(error: unknown): boolean {
  const e = error as { code?: string; cause?: { code?: string } };
  return e?.code === FOREIGN_KEY_VIOLATION || e?.cause?.code === FOREIGN_KEY_VIOLATION;
}

/** Raw row shape of the comment queries below (snake_case, as Postgres names the columns). */
type RawComment = {
  id: string;
  body: string;
  created_at: string | Date;
  author_id: string;
  username: string;
  upvotes: number;
  downvotes: number;
  my_vote: number;
};

/**
 * Converts a raw row into the API's camelCase shape. The driver may hand timestamps back as a Date or a
 * string depending on configuration, so both are normalized to an ISO string.
 * @param row One row from a comment query.
 */
function toComment(row: RawComment): CommentRow {
  return {
    id: row.id,
    body: row.body,
    createdAt: new Date(row.created_at).toISOString(),
    authorId: row.author_id,
    username: row.username,
    upvotes: row.upvotes,
    downvotes: row.downvotes,
    myVote: row.my_vote as VoteValue | 0,
  };
}

/**
 * Builds the comment data-access object (comments and their up/down votes, SystemDesign.md #39).
 * Writes are always scoped to the caller's user id, so nobody can delete another user's comment or
 * change another user's vote.
 * @param db Drizzle handle (injected).
 */
export function createCommentRepository(db: Db) {
  /**
   * Counts one comment's up and down votes and finds the viewer's own vote, in one query.
   * @returns The summary, or null if the comment does not exist.
   */
  async function voteSummary(commentId: string, viewerId: string): Promise<VoteSummary | null> {
    // An aggregate with no matching rows still returns one row (counts 0), so `found` is always there.
    const rows = await db.execute<{ found: boolean; upvotes: number; downvotes: number; my_vote: number }>(sql`
      SELECT
        EXISTS (SELECT 1 FROM comments WHERE id = ${commentId}::uuid) AS found,
        count(*) FILTER (WHERE value = 1)::int AS upvotes,
        count(*) FILTER (WHERE value = -1)::int AS downvotes,
        coalesce(max(value) FILTER (WHERE user_id = ${viewerId}::uuid), 0)::int AS my_vote
      FROM comment_votes
      WHERE comment_id = ${commentId}::uuid`);
    const row = rows[0];
    if (!row.found) return null;
    return { upvotes: row.upvotes, downvotes: row.downvotes, myVote: row.my_vote as VoteValue | 0 };
  }

  return {
    /**
     * Lists a meal's newest comments (at most COMMENT_LIST_LIMIT) with author, vote counts and the
     * viewer's own vote. One query: comments ⋈ users, LEFT JOIN votes (so comments with no votes
     * still appear), grouped per comment.
     * @param mealId The meal whose comments to list.
     * @param viewerId The caller; decides `myVote`.
     */
    async listForMeal(mealId: string, viewerId: string): Promise<CommentRow[]> {
      const rows = await db.execute<RawComment>(sql`
        SELECT
          c.id, c.body, c.created_at, c.user_id AS author_id, u.username,
          count(v.value) FILTER (WHERE v.value = 1)::int AS upvotes,
          count(v.value) FILTER (WHERE v.value = -1)::int AS downvotes,
          coalesce(max(v.value) FILTER (WHERE v.user_id = ${viewerId}::uuid), 0)::int AS my_vote
        FROM comments c
        JOIN users u ON u.id = c.user_id
        LEFT JOIN comment_votes v ON v.comment_id = c.id
        WHERE c.meal_id = ${mealId}::uuid
        GROUP BY c.id, u.username
        ORDER BY c.created_at DESC
        LIMIT ${COMMENT_LIST_LIMIT}`);
      return rows.map(toComment);
    },

    /**
     * Saves a new comment. The body must already be trimmed and 1-500 characters (the route checks;
     * the table's CHECK constraint is the backstop).
     * @returns The new comment, with no votes yet.
     */
    async addComment(userId: string, mealId: string, body: string): Promise<CommentRow> {
      // The CTE inserts and then joins users, so the author's name comes back in the same round trip.
      const rows = await db.execute<RawComment>(sql`
        WITH c AS (
          INSERT INTO comments (user_id, meal_id, body)
          VALUES (${userId}::uuid, ${mealId}::uuid, ${body})
          RETURNING id, body, created_at, user_id
        )
        SELECT c.id, c.body, c.created_at, c.user_id AS author_id, u.username,
               0 AS upvotes, 0 AS downvotes, 0 AS my_vote
        FROM c JOIN users u ON u.id = c.user_id`);
      return toComment(rows[0]);
    },

    /**
     * Deletes a comment only if `userId` wrote it; its votes go with it (ON DELETE CASCADE).
     * @returns True if a comment was deleted; false if it doesn't exist or belongs to someone else
     * (deliberately indistinguishable, so the API can't be used to probe for other users' comments).
     */
    async deleteOwn(userId: string, commentId: string): Promise<boolean> {
      const rows = await db.execute(sql`
        DELETE FROM comments WHERE id = ${commentId}::uuid AND user_id = ${userId}::uuid RETURNING id`);
      return rows.length > 0;
    },

    /**
     * Sets the user's vote on a comment to `value`, adding it or switching it. An upsert on the
     * (comment_id, user_id) primary key, so repeating it changes nothing and parallel calls can't
     * create two votes. Voting on your own comment is allowed.
     * @returns The comment's new counts and the user's vote, or null if the comment does not exist.
     */
    async setVote(userId: string, commentId: string, value: VoteValue): Promise<VoteSummary | null> {
      try {
        await db.execute(sql`
          INSERT INTO comment_votes (comment_id, user_id, value)
          VALUES (${commentId}::uuid, ${userId}::uuid, ${value})
          ON CONFLICT (comment_id, user_id) DO UPDATE SET value = EXCLUDED.value`);
      } catch (error) {
        // The foreign key to comments rejects a vote on a missing comment: report "not found".
        if (isForeignKeyViolation(error)) return null;
        throw error;
      }
      return voteSummary(commentId, userId);
    },

    /**
     * Removes the user's vote on a comment. Harmless if they had none.
     * @returns The comment's new counts, or null if the comment does not exist.
     */
    async removeVote(userId: string, commentId: string): Promise<VoteSummary | null> {
      await db.execute(sql`
        DELETE FROM comment_votes WHERE comment_id = ${commentId}::uuid AND user_id = ${userId}::uuid`);
      return voteSummary(commentId, userId);
    },
  };
}
export type CommentRepository = ReturnType<typeof createCommentRepository>;
