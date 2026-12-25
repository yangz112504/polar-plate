import { sql } from "drizzle-orm";
import { isForeignKeyViolation } from "../comments/commentRepository";
import type { Db } from "../db/client";
import { AS_OF, seenUntil } from "../notifications/watermark";

/** A user as shown in the friends lists: never the email. */
export type FriendRow = { id: string; username: string };
/** How one user stands to another: "outgoing" = they asked the other, "incoming" = the other asked them. */
export type Relation = "none" | "outgoing" | "incoming" | "friends";
/** The caller's friends (A-Z) and open requests in both directions (newest first). */
export type FriendLists = { friends: FriendRow[]; incoming: FriendRow[]; outgoing: FriendRow[] };

/**
 * Builds the SQL condition that finds the row of one pair. Postgres orders the two ids itself, so the order
 * always agrees with the table's `friendships_order` rule.
 * @param a One user's id.
 * @param b The other user's id.
 */
function isPair(a: string, b: string) {
  return sql`user_low = LEAST(${a}::uuid, ${b}::uuid) AND user_high = GREATEST(${a}::uuid, ${b}::uuid)`;
}

/**
 * Builds the data-access object for friend requests and friendships (Step 11, SystemDesign.md #42). One row
 * per pair: see `friendships` in the schema. Every change is a single SQL statement, so two people acting at
 * the same moment can't leave a half-finished state.
 * @param db Drizzle handle (injected).
 */
export function createFriendRepository(db: Db) {
  return {
    /**
     * Sends a friend request. If the other person already asked, the two become friends instead. Repeating
     * your own request, or adding someone who is already a friend, changes nothing.
     * @param me The sender.
     * @param other The user to add; must not be `me` (the database refuses it).
     * @returns "outgoing" (waiting for their answer) or "friends", or null if `other` does not exist.
     */
    async request(me: string, other: string): Promise<"outgoing" | "friends" | null> {
      try {
        // When the row exists, only a request from the OTHER person becomes accepted; otherwise the status
        // is written back unchanged. (DO UPDATE rather than DO NOTHING, which would return no row.)
        const rows = await db.execute<{ status: "pending" | "accepted" }>(sql`
          INSERT INTO friendships (user_low, user_high, requested_by)
          VALUES (LEAST(${me}::uuid, ${other}::uuid), GREATEST(${me}::uuid, ${other}::uuid), ${me}::uuid)
          ON CONFLICT (user_low, user_high) DO UPDATE
            SET status = CASE WHEN friendships.requested_by <> ${me}::uuid THEN 'accepted' ELSE friendships.status END
          RETURNING status`);
        return rows[0].status === "accepted" ? "friends" : "outgoing";
      } catch (error) {
        if (isForeignKeyViolation(error)) return null;
        throw error;
      }
    },

    /**
     * Accepts a request the other person sent. Accepting again is fine.
     * @param me The user accepting.
     * @param other The user who sent the request.
     * @returns True if they are now friends; false if there is no such request (it was cancelled, or it is
     *          the caller's own).
     */
    async accept(me: string, other: string): Promise<boolean> {
      const rows = await db.execute(sql`
        UPDATE friendships SET status = 'accepted'
        WHERE ${isPair(me, other)} AND (status = 'accepted' OR requested_by <> ${me}::uuid)
        RETURNING status`);
      return rows.length > 0;
    },

    /**
     * Cancels or declines a request, or ends a friendship. The check and the delete are one statement, so
     * the other person can't accept in between (*precondition check*).
     * @param me The user removing.
     * @param other The other user.
     * @param expected What the caller believes is there; anything else is left alone. Leave it out to delete
     *        whatever is there.
     * @returns How the two stand now: "none" if it was removed or nothing was there, otherwise the relation
     *          that did not match and was kept.
     */
    async remove(me: string, other: string, expected?: Exclude<Relation, "none">): Promise<Relation> {
      const matches = {
        outgoing: sql`AND status = 'pending' AND requested_by = ${me}::uuid`,
        incoming: sql`AND status = 'pending' AND requested_by <> ${me}::uuid`,
        friends: sql`AND status = 'accepted'`,
      };
      const rows = await db.execute(sql`
        DELETE FROM friendships WHERE ${isPair(me, other)} ${expected ? matches[expected] : sql``} RETURNING 1`);
      return rows.length > 0 ? "none" : this.relationTo(me, other);
    },

    /**
     * Lists a user's friends and open requests.
     * @param me The user.
     * @returns The lists, and `asOf`: the database's time when it read them, for `markSeen` in notificationRepository.ts.
     */
    async listFor(me: string): Promise<FriendLists & { asOf: string }> {
      // LEFT JOIN, so `as_of` comes back even without friends or requests: then there is one row, with a null
      // relation, which `pick` leaves out.
      const rows = await db.execute<FriendRow & { relation: keyof FriendLists | null; as_of: string }>(sql`
        SELECT ${AS_OF} AS as_of, listed.id, listed.username, listed.relation
        FROM (SELECT 1) one
        LEFT JOIN (
          SELECT u.id, u.username, f.status, f.created_at,
                 CASE WHEN f.status = 'accepted' THEN 'friends'
                      WHEN f.requested_by = ${me}::uuid THEN 'outgoing'
                      ELSE 'incoming' END AS relation
          FROM friendships f
          JOIN users u ON u.id = CASE WHEN f.user_low = ${me}::uuid THEN f.user_high ELSE f.user_low END
          WHERE f.user_low = ${me}::uuid OR f.user_high = ${me}::uuid
        ) listed ON true
        ORDER BY CASE WHEN listed.status = 'accepted' THEN lower(listed.username) END, listed.created_at DESC`);
      const pick = (relation: keyof FriendLists) =>
        rows.filter((r) => r.relation === relation).map(({ id, username }) => ({ id, username }));
      return { friends: pick("friends"), incoming: pick("incoming"), outgoing: pick("outgoing"), asOf: rows[0].as_of };
    },

    /**
     * Finds how `me` stands to `other`. This is what decides who may see private profile data.
     * @returns "none" also when `other` does not exist.
     */
    async relationTo(me: string, other: string): Promise<Relation> {
      const rows = await db.execute<{ status: "pending" | "accepted"; mine: boolean }>(sql`
        SELECT status, requested_by = ${me}::uuid AS mine FROM friendships WHERE ${isPair(me, other)}`);
      const row = rows[0];
      if (!row) return "none";
      if (row.status === "accepted") return "friends";
      return row.mine ? "outgoing" : "incoming";
    },

    /**
     * Counts a user's friends; open requests don't count.
     * @param userId The user.
     */
    async friendCount(userId: string): Promise<number> {
      const rows = await db.execute<{ n: number }>(sql`
        SELECT count(*)::int AS n FROM friendships
        WHERE (user_low = ${userId}::uuid OR user_high = ${userId}::uuid) AND status = 'accepted'`);
      return rows[0].n;
    },

    /**
     * Counts the requests waiting for this user's answer, for the account badge. Only those newer than the last
     * visit to the Notifications page; older ones stay in `listFor` until answered.
     * @param me The user.
     */
    async pendingCount(me: string): Promise<number> {
      const rows = await db.execute<{ n: number }>(sql`
        SELECT count(*)::int AS n FROM friendships
        WHERE (user_low = ${me}::uuid OR user_high = ${me}::uuid)
          AND status = 'pending' AND requested_by <> ${me}::uuid
          AND created_at > ${seenUntil(me)}`);
      return rows[0].n;
    },
  };
}
export type FriendRepository = ReturnType<typeof createFriendRepository>;
