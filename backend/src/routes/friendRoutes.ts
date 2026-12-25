import { Router, type RequestHandler } from "express";
import { rateLimit } from "express-rate-limit";
import { z } from "zod";
import type { FriendRepository } from "../friends/friendRepository";
import { callerId } from "./authMiddleware";
import { INVALID_USER_ID, userIdParam } from "./userIdParam";

/** Friend requests allowed per user in one window: plenty for real use, slow for spam. */
const REQUEST_LIMIT = 20;
const REQUEST_WINDOW_MS = 60 * 60 * 1000;
/** What the pressed button was about, so an outdated page can't remove something else. */
const removeQuery = z.object({ expect: z.enum(["outgoing", "incoming", "friends"]).optional() });

/**
 * Builds the friend routes (Step 11): list, count of waiting requests, send, accept, remove. Every route
 * requires a login and only ever changes a row the caller is part of (their id comes from the token).
 * @param deps.friends Friend repository.
 * @param deps.requireAuth Middleware that rejects requests without a valid token.
 */
export function createFriendRoutes(deps: { friends: FriendRepository; requireAuth: RequestHandler }): Router {
  const router = Router();
  router.use("/api/friends", deps.requireAuth);

  // Per user id and in memory, like the limiters in userRoutes.ts (use a shared store with several servers).
  const requestLimiter = rateLimit({
    windowMs: REQUEST_WINDOW_MS,
    limit: REQUEST_LIMIT,
    keyGenerator: (req) => callerId(req),
    standardHeaders: true,
    legacyHeaders: false,
    message: { message: "Too many friend requests. Try again later." },
  });

  // The caller's friends and open requests. `asOf` goes back to PUT /api/notifications/seen.
  router.get("/api/friends", async (req, res) => {
    res.json(await deps.friends.listFor(callerId(req)));
  });

  // For the account badge.
  router.get("/api/friends/requests/count", async (req, res) => {
    res.json({ count: await deps.friends.pendingCount(callerId(req)) });
  });

  // Send a request (or become friends, if they already asked). Idempotent.
  router.put("/api/friends/:userId", requestLimiter, async (req, res) => {
    const params = userIdParam.safeParse(req.params);
    if (!params.success) {
      res.status(400).json(INVALID_USER_ID);
      return;
    }
    const { userId } = params.data;
    if (userId === callerId(req)) {
      res.status(400).json({ message: "You can't add yourself" });
      return;
    }
    const relation = await deps.friends.request(callerId(req), userId);
    if (!relation) {
      res.status(404).json({ message: "User not found" });
      return;
    }
    res.json({ userId, relation });
  });

  // Accept a request. Separate from sending, so accepting one that was just cancelled can't send a new one.
  router.put("/api/friends/:userId/accept", async (req, res) => {
    const params = userIdParam.safeParse(req.params);
    if (!params.success) {
      res.status(400).json(INVALID_USER_ID);
      return;
    }
    const { userId } = params.data;
    if (!(await deps.friends.accept(callerId(req), userId))) {
      res.status(404).json({ message: "Friend request not found" });
      return;
    }
    res.json({ userId, relation: "friends" });
  });

  // Cancel, decline or unfriend. Fine if there was nothing. With ?expect=, something else than expected is
  // kept and answered with 409 and the current relation (e.g. they accepted just before you pressed Cancel).
  router.delete("/api/friends/:userId", async (req, res) => {
    const params = userIdParam.safeParse(req.params);
    if (!params.success) {
      res.status(400).json(INVALID_USER_ID);
      return;
    }
    const query = removeQuery.safeParse(req.query);
    if (!query.success) {
      res.status(400).json({ message: "expect must be outgoing, incoming or friends" });
      return;
    }
    const { userId } = params.data;
    const relation = await deps.friends.remove(callerId(req), userId, query.data.expect);
    if (relation !== "none") {
      const message =
        relation === "friends" ? "You are friends now, so nothing was removed." : "This changed in the meantime, so nothing was removed.";
      res.status(409).json({ userId, relation, message });
      return;
    }
    res.json({ userId, relation });
  });

  return router;
}
