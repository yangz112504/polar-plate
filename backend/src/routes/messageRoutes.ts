import { Router, type RequestHandler } from "express";
import { z } from "zod";
import { threadJson } from "../comments/commentJson";
import type { CommentRepository } from "../comments/commentRepository";
import { dayKey } from "../lib/dayKey";
import type { NotificationRepository } from "../notifications/notificationRepository";
import { callerId } from "./authMiddleware";

const messageIdParam = z.object({ messageId: z.uuid() });
/** Same answer for missing, expired and someone else's, so nobody can probe for other people's messages. */
const NOT_FOUND = { message: "Message not found" };
const INVALID_ID = { message: "Invalid message id" };

/**
 * Builds the inbox routes (Step 10): list, unread count, open a message's thread, mark as read. Every route
 * requires a login and only ever sees the caller's own messages from the last 7 days.
 * @param deps.notifications Message repository.
 * @param deps.comments Comment repository (to load a message's thread).
 * @param deps.requireAuth Middleware that rejects requests without a valid token.
 * @param deps.now Clock (injected so tests can fix the time).
 */
export function createMessageRoutes(deps: {
  notifications: NotificationRepository;
  comments: CommentRepository;
  requireAuth: RequestHandler;
  now: () => Date;
}): Router {
  const router = Router();
  router.use("/api/messages", deps.requireAuth);

  // The caller's messages, newest first. `asOf` goes back to PUT /api/notifications/seen.
  router.get("/api/messages", async (req, res) => {
    const listed = await deps.notifications.listFor(callerId(req), deps.now());
    const messages = listed.messages.map((m) => ({
      id: m.id,
      kind: m.kind,
      createdAt: m.createdAt,
      read: m.read,
      body: m.body,
      from: { id: m.fromId, username: m.fromUsername },
      meal: { date: m.serviceDate, hall: m.hall, meal: m.mealType },
    }));
    res.json({ messages, asOf: listed.asOf });
  });

  // For the unread badge.
  router.get("/api/messages/unread-count", async (req, res) => {
    res.json({ count: await deps.notifications.unreadCount(callerId(req), deps.now()) });
  });

  // The whole thread a message is about. This is also the only way to read a past day's thread. A GET
  // changes nothing, so marking as read is a separate request.
  router.get("/api/messages/:messageId/thread", async (req, res) => {
    const params = messageIdParam.safeParse(req.params);
    if (!params.success) {
      res.status(400).json(INVALID_ID);
      return;
    }
    const me = callerId(req);
    const target = await deps.notifications.findTarget(me, params.data.messageId, deps.now());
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
    const found = await deps.notifications.markRead(callerId(req), params.data.messageId, deps.now());
    if (!found) {
      res.status(404).json(NOT_FOUND);
      return;
    }
    res.json({ id: params.data.messageId, read: true });
  });

  return router;
}
