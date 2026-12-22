import { sql } from "drizzle-orm";
import type { Db } from "../db/client";
import { createNotificationRepository } from "../notifications/notificationRepository";
import { isForeignKeyViolation, toComment, type CommentRow, type RawComment } from "./commentRepository";
import { parseMentions } from "./parseMentions";

/**
 * What to post, and on which meal. `body` is already trimmed and validated; `parentId` is the comment being
 * replied to, or null for a top comment.
 */
export type NewComment = {
  userId: string;
  serviceDate: string;
  hall: string;
  mealType: string;
  body: string;
  parentId: string | null;
};

/**
 * Builds the "post a comment" operation, which writes to several tables: the meal (if it has no row yet),
 * the comment, and one message per person it replies to or tags (*fan-out on write*: the work happens once
 * when posting, so reading an inbox stays a simple lookup).
 * @param db Drizzle handle (injected).
 * @returns A function that posts one comment.
 */
export function createPostComment(db: Db) {
  const notifications = createNotificationRepository(db);

  /**
   * Saves a comment and its messages in one database round trip (SystemDesign.md #41). A single statement
   * is also a transaction by itself, so neither can exist without the other. If any messages were created,
   * everyone's expired ones are deleted in the background (*lazy cleanup*, so no scheduled job is needed):
   * the caller doesn't wait for it, and a failure is only logged.
   * @param input The comment to save.
   * @param now Current time, used to decide which messages have expired.
   * @returns The new comment, or null if the parent does not exist on this meal.
   */
  return async function postComment(input: NewComment, now: Date): Promise<CommentRow | null> {
    const names = sql.join(parseMentions(input.body).map((name) => sql`${name}`), sql`, `);
    let row: (RawComment & { messages: number }) | undefined;
    try {
      /*
       * WHAT THIS STATEMENT DOES (named steps in one WITH query, like ratingRepository.rateMeal):
       *
       *   step m:      Find the meal row, creating it if missing, and return its id. The DO UPDATE changes
       *                nothing; it is there because DO NOTHING would return no row for an existing meal.
       *
       *   step parent: Only for replies. Find the thread's top comment and its author. If the parent is itself
       *                a reply, that reply's top comment is used, so threads never get deeper than one level.
       *                Empty if the parent is missing or on another meal (which includes another day).
       *
       *   step c:      Save the comment. Inserts nothing if a parent was asked for but not found.
       *
       *   step n:      Save one message per person: 'reply' for the top comment's author, 'mention' for each
       *                tagged user. DISTINCT ON keeps one row per person and the ORDER BY puts 'reply' first.
       *                The comment's own author gets none, and names that match no user are ignored.
       *
       *   final SELECT: the new comment with its author's name, and how many messages were created.
       */
      const rows = await db.execute<RawComment & { messages: number }>(sql`
        WITH m AS (
          INSERT INTO meals (service_date, hall, meal_type)
          VALUES (${input.serviceDate}::date, ${input.hall}, ${input.mealType})
          ON CONFLICT (service_date, hall, meal_type) DO UPDATE SET service_date = EXCLUDED.service_date
          RETURNING id
        ),
        parent AS (
          SELECT top.id, top.user_id
          FROM comments p
          JOIN m ON m.id = p.meal_id
          JOIN comments top ON top.id = coalesce(p.parent_id, p.id)
          WHERE p.id = ${input.parentId}::uuid
        ),
        c AS (
          INSERT INTO comments (user_id, meal_id, body, parent_id)
          SELECT ${input.userId}::uuid, m.id, ${input.body}, (SELECT id FROM parent)
          FROM m
          WHERE ${input.parentId}::uuid IS NULL OR EXISTS (SELECT 1 FROM parent)
          RETURNING id, parent_id, body, created_at, user_id
        ),
        n AS (
          INSERT INTO notifications (recipient_id, comment_id, kind)
          SELECT DISTINCT ON (r.user_id) r.user_id, c.id, r.kind
          FROM c CROSS JOIN (
            SELECT user_id, 'reply' AS kind FROM parent
            UNION ALL
            SELECT id, 'mention' FROM users WHERE username = ANY(ARRAY[${names}]::text[])
          ) r
          WHERE r.user_id <> c.user_id
          ORDER BY r.user_id, (r.kind = 'reply') DESC
          RETURNING id
        )
        SELECT c.id, c.parent_id, c.body, c.created_at, c.user_id AS author_id, u.username,
               0 AS upvotes, 0 AS downvotes, 0 AS my_vote, (SELECT count(*)::int FROM n) AS messages
        FROM c JOIN users u ON u.id = c.user_id`);
      row = rows[0];
    } catch (error) {
      // The parent was deleted between finding it and inserting: same answer as "not found".
      if (input.parentId !== null && isForeignKeyViolation(error)) return null;
      throw error;
    }
    if (!row) return null;
    if (row.messages > 0) {
      // Deliberately not awaited: the comment is saved, so the user shouldn't wait for housekeeping.
      notifications.deleteExpired(now).catch((error) => console.error("Deleting expired messages failed:", error));
    }
    return toComment(row);
  };
}
export type PostComment = ReturnType<typeof createPostComment>;
