import { sql } from "drizzle-orm";
import type { Db } from "../db/client";
import type { MenuCategory } from "../db/schema";
import { AS_OF, seenUntil } from "./watermark";

/** How long a message stays in the inbox. */
const RETENTION_MS = 7 * 24 * 60 * 60 * 1000;
/** Most messages returned at once (the newest ones). */
export const MESSAGE_LIST_LIMIT = 50;

/** One inbox entry, with the comment it is about. */
export type MessageRow = {
  id: string;
  kind: "reply" | "mention";
  /** ISO 8601 timestamp. */
  createdAt: string;
  /** True if it was opened, or was already there when the user last opened the Notifications page. */
  read: boolean;
  body: string;
  fromId: string;
  fromUsername: string;
  /** The meal's day, 'YYYY-MM-DD'. */
  serviceDate: string;
  hall: string;
  mealType: string;
};

/** Where a message points: the comment it is about, that thread's top comment, and the meal with its saved menu (null if none). */
export type MessageTarget = {
  commentId: string; topId: string; serviceDate: string; hall: string; mealType: string; items: MenuCategory[] | null;
};

/**
 * The oldest creation time still shown.
 * @param now Current time.
 * @returns ISO timestamp, 7 days before `now`.
 */
function cutoff(now: Date): string {
  return new Date(now.getTime() - RETENTION_MS).toISOString();
}

/**
 * Builds the data-access object for messages (the `notifications` table, Step 10). Every read and update is
 * scoped to the recipient and to the last 7 days, so an expired message is invisible even before its row is
 * deleted. Messages are created by `postComment`, together with the comment.
 * @param db Drizzle handle (injected).
 */
export function createNotificationRepository(db: Db) {
  return {
    /**
     * Deletes every user's messages older than 7 days. The comments stay.
     * @param now Current time.
     */
    async deleteExpired(now: Date): Promise<void> {
      await db.execute(sql`DELETE FROM notifications WHERE created_at < ${cutoff(now)}::timestamptz`);
    },

    /**
     * Lists a user's messages, newest first (at most MESSAGE_LIST_LIMIT).
     * @param userId The recipient.
     * @param now Current time.
     * @returns The messages, and `asOf`: the database's time when it read them, for `markSeen`.
     */
    async listFor(userId: string, now: Date): Promise<{ messages: MessageRow[]; asOf: string }> {
      // LEFT JOIN, so `as_of` comes back even without messages: then there is one row, with a null id.
      const rows = await db.execute<{
        as_of: string; id: string | null; kind: "reply" | "mention"; created_at: string | Date; read: boolean; body: string;
        from_id: string; from_username: string; service_date: string; hall: string; meal_type: string;
      }>(sql`
        SELECT ${AS_OF} AS as_of, listed.*
        FROM (SELECT 1) one
        LEFT JOIN (
          SELECT n.id, n.kind, n.created_at,
                 (n.read_at IS NOT NULL OR n.created_at <= ${seenUntil(userId)}) AS read, c.body,
                 u.id AS from_id, u.username AS from_username,
                 m.service_date::text AS service_date, m.hall, m.meal_type
          FROM notifications n
          JOIN comments c ON c.id = n.comment_id
          JOIN users u ON u.id = c.user_id
          JOIN meals m ON m.id = c.meal_id
          WHERE n.recipient_id = ${userId}::uuid AND n.created_at >= ${cutoff(now)}::timestamptz
          ORDER BY n.created_at DESC
          LIMIT ${MESSAGE_LIST_LIMIT}
        ) listed ON true
        ORDER BY listed.created_at DESC`);
      const messages = rows.flatMap((r) => r.id === null ? [] : [{
        id: r.id,
        kind: r.kind,
        createdAt: new Date(r.created_at).toISOString(),
        read: r.read,
        body: r.body,
        fromId: r.from_id,
        fromUsername: r.from_username,
        serviceDate: r.service_date,
        hall: r.hall,
        mealType: r.meal_type,
      }]);
      return { messages, asOf: rows[0].as_of };
    },

    /**
     * Counts the unread messages among those `listFor` returns. Older ones are left out on purpose: the
     * user can't open them, so they would keep the badge lit for days. Unread means the same as in `listFor`.
     * @param userId The recipient.
     * @param now Current time.
     */
    async unreadCount(userId: string, now: Date): Promise<number> {
      const rows = await db.execute<{ n: number }>(sql`
        SELECT count(*) FILTER (WHERE read_at IS NULL AND created_at > ${seenUntil(userId)})::int AS n FROM (
          SELECT read_at, created_at FROM notifications
          WHERE recipient_id = ${userId}::uuid AND created_at >= ${cutoff(now)}::timestamptz
          ORDER BY created_at DESC
          LIMIT ${MESSAGE_LIST_LIMIT}
        ) listed`);
      return rows[0].n;
    },

    /**
     * Remembers that the user has seen everything up to a time, friend requests included. It never moves
     * backwards (a slow second tab) or past the database's current time (that would silence what comes next).
     * @param userId The user.
     * @param upTo ISO 8601 time, normally an `asOf`.
     */
    async markSeen(userId: string, upTo: string): Promise<void> {
      // GREATEST skips nulls, so this also works the first time.
      await db.execute(sql`
        UPDATE users SET notifications_seen_at = GREATEST(notifications_seen_at, LEAST(${upTo}::timestamptz, now()))
        WHERE id = ${userId}::uuid`);
    },

    /**
     * Finds what one of the user's messages points at.
     * @returns The target, or null if the message is missing, expired or someone else's (deliberately the
     * same answer, so nobody can probe for other people's messages).
     */
    async findTarget(userId: string, messageId: string, now: Date): Promise<MessageTarget | null> {
      const rows = await db.execute<{ comment_id: string; top_id: string; service_date: string; hall: string; meal_type: string; items: MenuCategory[] | null }>(sql`
        SELECT c.id AS comment_id, coalesce(c.parent_id, c.id) AS top_id,
               m.service_date::text AS service_date, m.hall, m.meal_type, m.items
        FROM notifications n
        JOIN comments c ON c.id = n.comment_id
        JOIN meals m ON m.id = c.meal_id
        WHERE n.id = ${messageId}::uuid AND n.recipient_id = ${userId}::uuid AND n.created_at >= ${cutoff(now)}::timestamptz`);
      const r = rows[0];
      return r ? { commentId: r.comment_id, topId: r.top_id, serviceDate: r.service_date, hall: r.hall, mealType: r.meal_type, items: r.items } : null;
    },

    /**
     * Marks one of the user's messages as read. Repeating it keeps the first read time.
     * @returns False if the message is missing, expired or someone else's.
     */
    async markRead(userId: string, messageId: string, now: Date): Promise<boolean> {
      const rows = await db.execute(sql`
        UPDATE notifications SET read_at = coalesce(read_at, now())
        WHERE id = ${messageId}::uuid AND recipient_id = ${userId}::uuid AND created_at >= ${cutoff(now)}::timestamptz
        RETURNING id`);
      return rows.length > 0;
    },
  };
}
export type NotificationRepository = ReturnType<typeof createNotificationRepository>;
