import { sql, type SQL } from "drizzle-orm";
import type { Db } from "../db/client";
import type { MealRef } from "../meals/mealIdOf";
import { parseMentions } from "./parseMentions";

/** Most top comments returned for one meal (newest first). Pagination can come when a meal gets this many. */
export const COMMENT_LIST_LIMIT = 100;
/** Most replies returned per top comment (the newest ones, listed oldest first). */
export const REPLY_LIST_LIMIT = 50;

/** A vote as stored: +1 (up) or -1 (down). "No vote" is 0 in API responses but never stored. */
export type VoteValue = 1 | -1;

/** A comment with its vote counts, seen by one viewer (`myVote` is that viewer's own vote, 0 if none). */
export type CommentRow = {
  id: string;
  /** The top comment this replies to; null for a top comment. */
  parentId: string | null;
  body: string;
  /** ISO 8601 timestamp. */
  createdAt: string;
  authorId: string;
  username: string;
  upvotes: number;
  downvotes: number;
  myVote: VoteValue | 0;
  /** The existing users tagged in `body`, each once, in order of appearance. */
  mentions: { id: string; username: string }[];
};

/** A top comment with its replies, oldest first. */
export type ThreadRow = CommentRow & { replies: CommentRow[] };

/** The vote counts of one comment plus the viewer's own vote; what a vote request returns. */
export type VoteSummary = { upvotes: number; downvotes: number; myVote: VoteValue | 0 };

/** Postgres error code for "foreign key violation" (here: the comment voted on or replied to does not exist). */
const FOREIGN_KEY_VIOLATION = "23503";

/**
 * True if a database error is a foreign key violation. Drizzle may wrap the driver's error, so the
 * code is checked on the error and on its `cause` (same approach as `isUniqueViolation`).
 * @param error Anything thrown by a query.
 */
export function isForeignKeyViolation(error: unknown): boolean {
  const e = error as { code?: string; cause?: { code?: string } };
  return e?.code === FOREIGN_KEY_VIOLATION || e?.cause?.code === FOREIGN_KEY_VIOLATION;
}

/** Raw row shape of the comment queries below (snake_case, as Postgres names the columns). */
export type RawComment = {
  id: string;
  parent_id: string | null;
  body: string;
  created_at: string | Date;
  author_id: string;
  username: string;
  upvotes: number;
  downvotes: number;
  my_vote: number;
  tag_candidates: { id: string; username: string }[];
};

/**
 * The `tag_candidates` column of a comment query: the users whose name follows an @ in the comment `c`. Looked up
 * inside the query, so knowing who is tagged costs no extra round trip. The pattern is deliberately a little loose
 * (it also matches inside an email address); `toComment` applies the exact rule, so that lives only in `parseMentions`.
 */
export const TAG_CANDIDATES = sql`(
  SELECT coalesce(json_agg(json_build_object('id', t.id, 'username', t.username)), '[]'::json)
  FROM users t
  WHERE t.username IN (SELECT (regexp_matches(c.body, '@([A-Za-z0-9_-]{3,20})', 'g'))[1])
) AS tag_candidates`;

/**
 * Converts a raw row into the API's camelCase shape. The driver may hand timestamps back as a Date or a
 * string depending on configuration, so both are normalized to an ISO string. Of the tag candidates, only those
 * that `parseMentions` finds in the text are kept.
 * @param row One row from a comment query.
 */
export function toComment(row: RawComment): CommentRow {
  return {
    id: row.id,
    parentId: row.parent_id,
    body: row.body,
    createdAt: new Date(row.created_at).toISOString(),
    authorId: row.author_id,
    username: row.username,
    upvotes: row.upvotes,
    downvotes: row.downvotes,
    myVote: row.my_vote as VoteValue | 0,
    mentions: parseMentions(row.body).flatMap((name) => row.tag_candidates.filter((t) => t.username === name)),
  };
}

/**
 * Builds the comment data-access object (comments and their up/down votes, SystemDesign.md #39). Creating a
 * comment is not here but in `postComment`, because it also writes meals and messages.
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

  /**
   * Loads top comments, each with its newest replies (at most REPLY_LIST_LIMIT, oldest first), and for every
   * one the author, vote counts and the viewer's own vote. One query: `ranked` numbers each thread's
   * replies from newest to oldest (a window function), and the final SELECT joins users and votes (LEFT
   * JOIN, so comments with no votes still appear). The flat rows are then grouped into threads here.
   * @param topIds Query that selects the ids of the top comments to load.
   * @param viewerId The caller; decides `myVote`.
   * @param alwaysShow A comment to include even if it is older than the newest replies; null for none.
   * @returns The threads, newest top comment first.
   */
  async function loadThreads(topIds: SQL, viewerId: string, alwaysShow: string | null = null): Promise<ThreadRow[]> {
    const rows = await db.execute<RawComment>(sql`
      WITH top AS (${topIds}),
      ranked AS (
        SELECT r.id, row_number() OVER (PARTITION BY r.parent_id ORDER BY r.created_at DESC) AS n
        FROM comments r JOIN top ON top.id = r.parent_id
      ),
      shown AS (
        SELECT id FROM top
        UNION ALL
        SELECT id FROM ranked WHERE n <= ${REPLY_LIST_LIMIT} OR id = ${alwaysShow}::uuid
      )
      SELECT
        c.id, c.parent_id, c.body, c.created_at, c.user_id AS author_id, u.username,
        count(v.value) FILTER (WHERE v.value = 1)::int AS upvotes,
        count(v.value) FILTER (WHERE v.value = -1)::int AS downvotes,
        coalesce(max(v.value) FILTER (WHERE v.user_id = ${viewerId}::uuid), 0)::int AS my_vote,
        ${TAG_CANDIDATES}
      FROM shown
      JOIN comments c ON c.id = shown.id
      JOIN users u ON u.id = c.user_id
      LEFT JOIN comment_votes v ON v.comment_id = c.id
      GROUP BY c.id, u.username
      ORDER BY c.created_at DESC`);
    const comments = rows.map(toComment);
    // A Map keeps insertion order, so the threads stay newest first.
    const threads = new Map<string, ThreadRow>();
    for (const c of comments) if (c.parentId === null) threads.set(c.id, { ...c, replies: [] });
    // Rows are newest first; walking them backwards appends each thread's replies oldest first.
    for (const c of comments.reverse()) if (c.parentId !== null) threads.get(c.parentId)?.replies.push(c);
    return [...threads.values()];
  }

  return {
    /**
     * Lists a meal's newest top comments (at most COMMENT_LIST_LIMIT), newest first, with their replies.
     * @param mealId The meal whose comments to list: its id, or `mealIdOf(...)` to look it up in the same query.
     * @param viewerId The caller; decides `myVote`.
     */
    async listForMeal(mealId: MealRef, viewerId: string): Promise<ThreadRow[]> {
      return loadThreads(
        sql`SELECT id FROM comments
            WHERE meal_id = ${mealId}::uuid AND parent_id IS NULL
            ORDER BY created_at DESC
            LIMIT ${COMMENT_LIST_LIMIT}`,
        viewerId,
      );
    },

    /**
     * Loads one thread, whatever day its meal was on.
     * @param topId Id of the top comment (not of a reply).
     * @param viewerId The caller; decides `myVote`.
     * @param alwaysShow A comment that must be included however old it is (the one a message is about).
     * @returns The top comment with its replies, or null if there is no such top comment.
     */
    async findThread(topId: string, viewerId: string, alwaysShow: string): Promise<ThreadRow | null> {
      const threads = await loadThreads(sql`SELECT id FROM comments WHERE id = ${topId}::uuid AND parent_id IS NULL`, viewerId, alwaysShow);
      return threads[0] ?? null;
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
