import { sql } from "drizzle-orm";
import {
  check, date, index, integer, jsonb, numeric, pgTable, primaryKey, smallint, text, timestamp, unique, uuid,
  type AnyPgColumn,
} from "drizzle-orm/pg-core";

/** One row = one account. */
export const users = pgTable("users", {
  id: uuid("id").primaryKey().defaultRandom(),
  username: text("username").notNull().unique(),
  email: text("email").notNull().unique(),
  // Holds a bcrypt hash, never plaintext (the column is named "password" by choice).
  password: text("password").notNull(),
  // Bumped on every password change; a JWT is only valid while its claim matches this value.
  tokenVersion: integer("token_version").notNull().default(0),
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
}).enableRLS(); // RLS on + no policies = Supabase's public REST API can't read this table.

/** Shape of the scraped menu stored in `meals.items`. */
export type MenuCategory = { category: string; items: string[] };

/** One row = one hall's meal on one day; doubles as the daily menu cache. */
export const meals = pgTable(
  "meals",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    serviceDate: date("service_date").notNull(),
    hall: text("hall").notNull(),
    mealType: text("meal_type").notNull(),
    items: jsonb("items").$type<MenuCategory[]>(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [unique().on(t.serviceDate, t.hall, t.mealType)],
).enableRLS();

/** One row = one user's score for one meal. Re-rating updates the row. */
export const ratings = pgTable(
  "ratings",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id").notNull().references(() => users.id),
    mealId: uuid("meal_id").notNull().references(() => meals.id),
    score: numeric("score", { precision: 2, scale: 1 }).notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    updatedAt: timestamp("updated_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique().on(t.userId, t.mealId),
    // The (user_id, meal_id) unique index can't serve lookups by meal alone (meal_id is its second
    // column), so this one keeps "all ratings of a meal" and the stats joins fast (SystemDesign.md #36).
    index("ratings_meal_id_idx").on(t.mealId),
    check("score_range_half_steps", sql`${t.score} >= 0.5 AND ${t.score} <= 5.0 AND (${t.score} * 2) = floor(${t.score} * 2)`),
  ],
).enableRLS();

/**
 * One row = one meal a user pinned as a favorite. A user can only favorite a meal they rated (checked
 * when adding), and has at most 3 favorites: `slot` is 1-3 and each slot is used once per user.
 */
export const favorites = pgTable(
  "favorites",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id").notNull().references(() => users.id),
    mealId: uuid("meal_id").notNull().references(() => meals.id),
    slot: smallint("slot").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    unique().on(t.userId, t.mealId),
    // The database itself caps favorites at 3 per user, even if two requests race.
    unique("favorites_user_slot_unique").on(t.userId, t.slot),
    check("favorites_slot_range", sql`${t.slot} >= 1 AND ${t.slot} <= 3`),
  ],
).enableRLS();

/**
 * One row = one comment a user posted on a meal (SystemDesign.md #39). A user may post many per meal.
 * The 1-500 character rule is checked by the API and again here, so no path can store a bad body.
 * A reply is a comment whose `parentId` is a top comment (null = top comment). Threads are one level deep:
 * the repository always stores the top comment's id, never another reply's. Deleting a top comment
 * deletes its replies (cascade).
 */
export const comments = pgTable(
  "comments",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    userId: uuid("user_id").notNull().references(() => users.id),
    mealId: uuid("meal_id").notNull().references(() => meals.id),
    // The explicit return type is needed because the table refers to itself (TypeScript can't infer a cycle).
    parentId: uuid("parent_id").references((): AnyPgColumn => comments.id, { onDelete: "cascade" }),
    body: text("body").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    // Serves "newest comments for this meal": find the meal's rows, already in time order.
    index("comments_meal_created_idx").on(t.mealId, t.createdAt),
    // Serves "newest replies of this comment" and the cascade delete.
    index("comments_parent_created_idx").on(t.parentId, t.createdAt),
    check("comments_body_length", sql`char_length(${t.body}) BETWEEN 1 AND 500`),
  ],
).enableRLS();

/**
 * One row = one user's vote on one comment: +1 (up) or -1 (down). The primary key allows one vote per
 * user per comment, so switching a vote is an upsert and double voting is impossible even under a race.
 * Deleting a comment deletes its votes (cascade).
 */
export const commentVotes = pgTable(
  "comment_votes",
  {
    userId: uuid("user_id").notNull().references(() => users.id),
    commentId: uuid("comment_id").notNull().references(() => comments.id, { onDelete: "cascade" }),
    value: smallint("value").notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    // comment_id first: the same index then also serves "all votes of a comment" (the counts and the
    // cascade delete). Nothing looks votes up by user alone, so no second index is needed.
    primaryKey({ columns: [t.commentId, t.userId] }),
    check("comment_votes_value", sql`${t.value} IN (-1, 1)`),
  ],
).enableRLS();

/**
 * One row = one message in a user's inbox: a comment that replies to them or tags them (Step 10).
 * The sender and the text are not copied here; they come from the comment, so a rename or a delete always
 * shows. One message per person per comment, enforced by the unique key. Kept for 7 days.
 */
export const notifications = pgTable(
  "notifications",
  {
    id: uuid("id").primaryKey().defaultRandom(),
    recipientId: uuid("recipient_id").notNull().references(() => users.id),
    commentId: uuid("comment_id").notNull().references(() => comments.id, { onDelete: "cascade" }),
    kind: text("kind").$type<"reply" | "mention">().notNull(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
    // Null until the recipient opens the message.
    readAt: timestamp("read_at", { withTimezone: true }),
  },
  (t) => [
    // comment_id first, so this index also serves the cascade when a comment is deleted.
    unique().on(t.commentId, t.recipientId),
    // Serves "this user's newest messages" and the unread count.
    index("notifications_recipient_created_idx").on(t.recipientId, t.createdAt),
    // Serves the cleanup of everyone's expired messages.
    index("notifications_created_idx").on(t.createdAt),
    check("notifications_kind", sql`${t.kind} IN ('reply', 'mention')`),
  ],
).enableRLS();
