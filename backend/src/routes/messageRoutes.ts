import { Router, type RequestHandler } from "express";
import { z } from "zod";
import { threadJson } from "../comments/commentJson";
import type { CommentRepository } from "../comments/commentRepository";
import { dayKey } from "../lib/dayKey";
import type { MessageCursor, NotificationRepository } from "../notifications/notificationRepository";
import type { RatingRepository } from "../ratings/ratingRepository";
import { callerId } from "./authMiddleware";

const messageIdParam = z.object({ messageId: z.uuid() });
/** Same answer for missing, hidden (unfriended) and someone else's, so nobody can probe for other people's messages. */
const NOT_FOUND = { message: "Message not found" };
const INVALID_ID = { message: "Invalid message id" };

const cursorParts = z.tuple([z.iso.datetime(), z.uuid()]);
// `before` is a `nextCursor` from an earlier answer, "<time>_<message id>". Checked strictly, because it goes into a query.
const listQuery = z.object({
  before: z
    .string()
    .transform((text) => text.split("_"))
    .pipe(cursorParts)
    .transform(([time, id]): MessageCursor => ({ time, id }))
    .optional(),
});
// Required, so a request that forgets the time is refused instead of deleting everything.
const clearQuery = z.object({ upTo: z.iso.datetime() });
/** Writes a cursor as the text that `listQuery` reads. */
const cursorText = (cursor: MessageCursor) => `${cursor.time}_${cursor.id}`;

/**
 * Builds the inbox routes (Step 10): list, unread count, open a message's thread, mark as read, and
 * delete one or all (Step 18). Every route
 * requires a login and only ever sees the caller's own messages.
 * @param deps.notifications Message repository.
 * @param deps.comments Comment repository (to load a message's thread).
 * @param deps.ratings Rating repository (to load the rating a message is about).
 * @param deps.requireAuth Middleware that rejects requests without a valid token.
 * @param deps.now Clock (injected so tests can fix the time).
 */
export function createMessageRoutes(deps: {
  notifications: NotificationRepository;
  comments: CommentRepository;
  ratings: RatingRepository;
  requireAuth: RequestHandler;
  now: () => Date;
}): Router {
  const router = Router();
  router.use("/api/messages", deps.requireAuth);

  // One page of the caller's messages, newest first. `asOf` goes back to PUT /api/notifications/seen; `nextCursor`
  // goes back as ?before= to get the older ones (null on the last page).
  router.get("/api/messages", async (req, res) => {
    const query = listQuery.safeParse(req.query);
    if (!query.success) {
      res.status(400).json({ message: "Invalid before" });
      return;
    }
    const me = callerId(req);
    const listed = await deps.notifications.listFor(me, query.data.before ?? null);
    const messages = listed.messages.map((m) => ({
      id: m.id,
      kind: m.kind,
      createdAt: m.createdAt,
      read: m.read,
      body: m.body,
      from: { id: m.fromId, username: m.fromUsername },
      meal: { date: m.serviceDate, hall: m.hall, meal: m.mealType },
      ratingOwner: m.ratingOwner && { ...m.ratingOwner, isMe: m.ratingOwner.id === me },
    }));
    res.json({ messages, asOf: listed.asOf, nextCursor: listed.next && cursorText(listed.next) });
  });

  // For the unread badge.
  router.get("/api/messages/unread-count", async (req, res) => {
    res.json({ count: await deps.notifications.unreadCount(callerId(req)) });
  });

  // What a message is about. For a campus comment the whole thread; this is also the only way to read a past day's
  // thread. For a comment on a rating just that rating, without its private note: the comments themselves come from
  // GET /api/rating-comments. A GET changes nothing, so marking as read is a separate request.
  router.get("/api/messages/:messageId/thread", async (req, res) => {
    const params = messageIdParam.safeParse(req.params);
    if (!params.success) {
      res.status(400).json(INVALID_ID);
      return;
    }
    const me = callerId(req);
    const target = await deps.notifications.findTarget(me, params.data.messageId);
    if (target?.type === "rating") {
      // `findTarget` has checked that the caller may see this rating.
      const rated = await deps.ratings.findEntry(target.ratingId);
      if (!rated) {
        res.status(404).json(NOT_FOUND); // deleted between the two queries
        return;
      }
      res.json({ highlightId: target.commentId, rating: { owner: { ...rated.owner, isMe: rated.owner.id === me }, entry: rated.entry } });
      return;
    }
    // The thread can only be missing if it was deleted between the two queries.
    const thread = target && (await deps.comments.findThread(target.topId, me, target.commentId));
    if (!target || !thread) {
      res.status(404).json(NOT_FOUND);
      return;
    }
    res.json({
      meal: { date: target.serviceDate, hall: target.hall, meal: target.mealType, items: target.items },
      // Only today's meals take replies (same rule as POST /api/comments).
      canReply: target.serviceDate === dayKey(deps.now()),
      highlightId: target.commentId,
      comment: threadJson(thread, me),
    });
  });

  // Mark one message as read. Idempotent.
  router.put("/api/messages/:messageId/read", async (req, res) => {
    const params = messageIdParam.safeParse(req.params);
    if (!params.success) {
      res.status(400).json(INVALID_ID);
      return;
    }
    const found = await deps.notifications.markRead(callerId(req), params.data.messageId);
    if (!found) {
      res.status(404).json(NOT_FOUND);
      return;
    }
    res.json({ id: params.data.messageId, read: true });
  });

  // Delete all of the caller's messages up to `upTo`: the `asOf` of the list they saw, so newer ones are kept.
  router.delete("/api/messages", async (req, res) => {
    const query = clearQuery.safeParse(req.query);
    if (!query.success) {
      res.status(400).json({ message: "upTo must be an ISO 8601 time" });
      return;
    }
    await deps.notifications.deleteAll(callerId(req), query.data.upTo);
    res.status(204).end();
  });

  // Delete one message. The comment it is about stays.
  router.delete("/api/messages/:messageId", async (req, res) => {
    const params = messageIdParam.safeParse(req.params);
    if (!params.success) {
      res.status(400).json(INVALID_ID);
      return;
    }
    if (!(await deps.notifications.deleteOne(callerId(req), params.data.messageId))) {
      res.status(404).json(NOT_FOUND);
      return;
    }
    res.status(204).end();
  });

  return router;
}
