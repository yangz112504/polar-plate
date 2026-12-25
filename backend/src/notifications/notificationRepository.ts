import { sql, type SQL } from "drizzle-orm";
import type { Db } from "../db/client";
import type { MenuCategory } from "../db/schema";
import { mayReadRating } from "../ratings/mayReadRating";
import { AS_OF, exactTime, seenUntil } from "./watermark";

/** Messages per page. */
export const MESSAGE_PAGE_SIZE = 20;
/** The unread count looks at this many of the newest messages, so counting stays cheap however long the inbox is. */
const UNREAD_COUNT_LIMIT = 50;

export type MessageKind = "reply" | "mention" | "comment";

/** One inbox entry, with the comment it is about. */
export type MessageRow = {
  id: string;
  kind: MessageKind;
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
  /** For a comment on a rating: whose rating it is. Null for a campus comment. */
  ratingOwner: { id: string; username: string } | null;
};

/**
 * The last message of a page; the next page starts after it. The id decides between messages with the same time.
 * `time` is text with microseconds (see `exactTime`).
 */
export type MessageCursor = { time: string; id: string };

/** One page of the inbox. */
export type MessagePage = {
  messages: MessageRow[];
  /** The database's time when it read the page, for `markSeen`. */
  asOf: string;
  /** Where the next page starts; null if this is the last one. */
  next: MessageCursor | null;
};

/**
 * Where a message points. A campus comment: that comment, its thread's top comment, and the meal with its saved menu
 * (null if none). A comment on a rating: that comment and the rating.
 */
export type MessageTarget =
  | { type: "campus"; commentId: string; topId: string; serviceDate: string; hall: string; mealType: string; items: MenuCategory[] | null }
  | { type: "rating"; commentId: string; ratingId: string };

/**
 * Builds the SQL condition "this message (`n`) is the user's, and they may still read what it is about". Everyone
 * may read campus comments; comments on a rating need the friendship, checked on every request, so an unfriend
 * hides the messages at once (SystemDesign.md #46). Every query below must use it, except `deleteAll`.
 * @param userId The recipient.
 */
function visibleTo(userId: string): SQL {
  return sql`n.recipient_id = ${userId}::uuid AND (n.rating_comment_id IS NULL OR EXISTS (
    SELECT 1 FROM rating_comments rc JOIN ratings r ON r.id = rc.rating_id
    WHERE rc.id = n.rating_comment_id AND ${mayReadRating(sql`${userId}::uuid`)}))`;
}

/**
 * Builds the data-access object for messages (the `notifications` table, Step 10). Every read and update is
 * scoped to what the recipient may see. Messages never expire (SystemDesign.md #48). They are created together with
 * the comment, by `postComment` and `ratingCommentRepository.add`.
 * @param db Drizzle handle (injected).
 */
export function createNotificationRepository(db: Db) {
  return {
    /**
     * Lists a user's messages, newest first, one page of MESSAGE_PAGE_SIZE at a time (*keyset pagination*: "the
     * ones older than this", which stays fast and doesn't shift when messages come or go).
     * @param userId The recipient.
     * @param before Where the page starts (the previous page's `next`); null for the newest messages.
     */
    async listFor(userId: string, before: MessageCursor | null): Promise<MessagePage> {
      const older = before ? sql`AND (n.created_at, n.id) < (${before.time}::timestamptz, ${before.id}::uuid)` : sql``;
      // LEFT JOIN on `listed`, so `as_of` comes back even without messages: then there is one row, with a null id.
      // A campus comment fills c, a comment on a rating fills rc, r and o; coalesce takes whichever is there.
      const rows = await db.execute<{
        as_of: string; id: string | null; kind: MessageKind; exact_time: string; created_at: string | Date; read: boolean; body: string;
        from_id: string; from_username: string; service_date: string; hall: string; meal_type: string;
        owner_id: string | null; owner_username: string;
      }>(sql`
        SELECT ${AS_OF} AS as_of, listed.*
        FROM (SELECT 1) one
        LEFT JOIN (
          SELECT n.id, n.kind, n.created_at, ${exactTime(sql`n.created_at`)} AS exact_time,
                 (n.read_at IS NOT NULL OR n.created_at <= ${seenUntil(userId)}) AS read,
                 coalesce(c.body, rc.body) AS body,
                 u.id AS from_id, u.username AS from_username,
                 m.service_date::text AS service_date, m.hall, m.meal_type,
                 o.id AS owner_id, o.username AS owner_username
          FROM notifications n
          LEFT JOIN comments c ON c.id = n.comment_id
          LEFT JOIN rating_comments rc ON rc.id = n.rating_comment_id
          LEFT JOIN ratings r ON r.id = rc.rating_id
          LEFT JOIN users o ON o.id = r.user_id
          JOIN users u ON u.id = coalesce(c.user_id, rc.author_id)
          JOIN meals m ON m.id = coalesce(c.meal_id, r.meal_id)
          WHERE ${visibleTo(userId)} ${older}
          ORDER BY n.created_at DESC, n.id DESC
          LIMIT ${MESSAGE_PAGE_SIZE + 1}
        ) listed ON true
        ORDER BY listed.created_at DESC, listed.id DESC`);
      // One more than a page was asked for: if it came, there is a next page.
      const page = rows.slice(0, MESSAGE_PAGE_SIZE);
      const last = page[page.length - 1];
      const messages = page.flatMap((r) => r.id === null ? [] : [{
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
        ratingOwner: r.owner_id === null ? null : { id: r.owner_id, username: r.owner_username },
      }]);
      const next = rows.length > MESSAGE_PAGE_SIZE && last.id !== null ? { time: last.exact_time, id: last.id } : null;
      return { messages, asOf: rows[0].as_of, next };
    },

    /**
     * Counts the unread messages among the UNREAD_COUNT_LIMIT newest ones. Unread means the same as in `listFor`.
     * @param userId The recipient.
     */
    async unreadCount(userId: string): Promise<number> {
      const rows = await db.execute<{ n: number }>(sql`
        SELECT count(*) FILTER (WHERE read_at IS NULL AND created_at > ${seenUntil(userId)})::int AS n FROM (
          SELECT n.read_at, n.created_at FROM notifications n
          WHERE ${visibleTo(userId)}
          ORDER BY n.created_at DESC
          LIMIT ${UNREAD_COUNT_LIMIT}
        ) newest`);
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
     * @returns The target, or null if the message is missing, someone else's or no longer visible (deliberately the
     * same answer, so nobody can probe for other people's messages).
     */
    async findTarget(userId: string, messageId: string): Promise<MessageTarget | null> {
      const rows = await db.execute<
        | { comment_id: string; rating_id: string; top_id: null }
        | { comment_id: string; rating_id: null; top_id: string; service_date: string; hall: string; meal_type: string; items: MenuCategory[] | null }
      >(sql`
        SELECT coalesce(c.id, rc.id) AS comment_id, rc.rating_id, coalesce(c.parent_id, c.id) AS top_id,
               m.service_date::text AS service_date, m.hall, m.meal_type, m.items
        FROM notifications n
        LEFT JOIN comments c ON c.id = n.comment_id
        LEFT JOIN meals m ON m.id = c.meal_id
        LEFT JOIN rating_comments rc ON rc.id = n.rating_comment_id
        WHERE n.id = ${messageId}::uuid AND ${visibleTo(userId)}`);
      const r = rows[0];
      if (!r) return null;
      if (r.rating_id !== null) return { type: "rating", commentId: r.comment_id, ratingId: r.rating_id };
      return { type: "campus", commentId: r.comment_id, topId: r.top_id, serviceDate: r.service_date, hall: r.hall, mealType: r.meal_type, items: r.items };
    },

    /**
     * Marks one of the user's messages as read. Repeating it keeps the first read time.
     * @returns False if the message is missing, someone else's or no longer visible.
     */
    async markRead(userId: string, messageId: string): Promise<boolean> {
      const rows = await db.execute(sql`
        UPDATE notifications n SET read_at = coalesce(n.read_at, now())
        WHERE n.id = ${messageId}::uuid AND ${visibleTo(userId)}
        RETURNING n.id`);
      return rows.length > 0;
    },

    /**
     * Deletes one of the user's messages for good. The comment it is about stays.
     * @returns False if the message is missing, someone else's or no longer visible.
     */
    async deleteOne(userId: string, messageId: string): Promise<boolean> {
      const rows = await db.execute(sql`
        DELETE FROM notifications n WHERE n.id = ${messageId}::uuid AND ${visibleTo(userId)} RETURNING n.id`);
      return rows.length > 0;
    },

    /**
     * Deletes all of a user's messages up to a time, for good. This includes the ones hidden by an unfriend, which
     * is why it doesn't use `visibleTo`: they would otherwise reappear when the two become friends again.
     * @param userId The recipient.
     * @param upTo ISO 8601 time, normally an `asOf`, so messages that arrived after the list was loaded are kept.
     */
    async deleteAll(userId: string, upTo: string): Promise<void> {
      await db.execute(sql`
        DELETE FROM notifications WHERE recipient_id = ${userId}::uuid AND created_at <= ${upTo}::timestamptz`);
    },
  };
}
export type NotificationRepository = ReturnType<typeof createNotificationRepository>;
