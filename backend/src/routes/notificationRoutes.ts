import { Router, type RequestHandler } from "express";
import { z } from "zod";
import type { NotificationRepository } from "../notifications/notificationRepository";
import { callerId } from "./authMiddleware";
import { parseOr400 } from "./parseOr400";

const seenBody = z.object({ upTo: z.iso.datetime() });

/**
 * Builds the route that clears the account badge (Step 13, SystemDesign.md #45). It covers replies, tags and
 * friend requests at once, which is why it belongs to neither the message routes nor the friend routes.
 * @param deps.notifications Notification repository.
 * @param deps.requireAuth Middleware that rejects requests without a valid token.
 */
export function createNotificationRoutes(deps: { notifications: NotificationRepository; requireAuth: RequestHandler }): Router {
  const router = Router();

  // Everything up to `upTo` was seen. That is the `asOf` of the lists the page showed, not "now", so what arrived
  // in between still counts as new. Idempotent.
  router.put("/api/notifications/seen", deps.requireAuth, async (req, res) => {
    const body = parseOr400(seenBody, req.body, { message: "upTo must be an ISO 8601 time" }, res);    if (!body) return;
    await deps.notifications.markSeen(callerId(req), body.upTo);
    res.status(204).end();
  });

  return router;
}
