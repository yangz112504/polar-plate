import { Router, type RequestHandler } from "express";
import type { FriendRepository, Relation } from "../friends/friendRepository";
import { dayKey } from "../lib/dayKey";
import type { RatingRepository } from "../ratings/ratingRepository";
import { computeStreak } from "../streaks/computeStreak";
import type { UserRepository } from "../users/userRepository";
import { callerId } from "./authMiddleware";
import { historyQuery, INVALID_HISTORY_QUERY } from "./historyRoutes";
import { INVALID_USER_ID, userIdParam } from "./userIdParam";

/**
 * The refusal for anyone who is not a friend. Sent with 404, not 403, because the frontend treats every 403
 * as a bad login and logs the user out. An unknown user gets the same answer.
 */
const FRIENDS_ONLY = { message: "Only friends can see this" };

/**
 * Builds the routes behind the profile page `/people/:userId` (Step 11, SystemDesign.md #42). Any logged-in
 * user gets the public card (name, bio, friend and rating counts); the streak, history and friends list need an accepted friendship (or your own
 * profile). The server decides that on every request, so unfriending takes effect at once.
 * @param deps.users User repository (name and bio).
 * @param deps.friends Friend repository (relation, friends list, friend count).
 * @param deps.ratings Rating repository (history, rating count, rated days).
 * @param deps.requireAuth Middleware that rejects requests without a valid token.
 * @param deps.now Clock; the streak uses the server's New York day.
 */
export function createProfileRoutes(deps: {
  users: UserRepository;
  friends: FriendRepository;
  ratings: RatingRepository;
  requireAuth: RequestHandler;
  now: () => Date;
}): Router {
  const router = Router();

  /** How the viewer stands to the profile's owner. */
  const relationOf = async (viewer: string, owner: string): Promise<Relation | "self"> =>
    viewer === owner ? "self" : deps.friends.relationTo(viewer, owner);
  /** The one rule for private data: your own, or a friend's. */
  const maySeeAll = (relation: Relation | "self") => relation === "self" || relation === "friends";

  // The public card, plus the streak for friends.
  router.get("/api/users/:userId/profile", deps.requireAuth, async (req, res) => {
    const params = userIdParam.safeParse(req.params);
    if (!params.success) {
      res.status(400).json(INVALID_USER_ID);
      return;
    }
    const { userId } = params.data;
    // Independent lookups, sent together so the wait is one round trip instead of four.
    const [user, friendCount, ratingCount, relation] = await Promise.all([
      deps.users.findSessionUserById(userId),
      deps.friends.friendCount(userId),
      deps.ratings.countUserRatings(userId),
      relationOf(callerId(req), userId),
    ]);
    if (!user) {
      res.status(404).json({ message: "User not found" });
      return;
    }
    const streak = maySeeAll(relation) ? computeStreak(await deps.ratings.listRatedDays(userId), dayKey(deps.now())) : null;
    // Fields are picked one by one, so the email in `user` can never slip into the answer.
    res.json({ user: { id: user.id, username: user.username, bio: user.bio }, friendCount, ratingCount, relation, streak });
  });

  // A friend's rating history: same query options and shape as /api/users/me/history.
  router.get("/api/users/:userId/history", deps.requireAuth, async (req, res) => {
    const params = userIdParam.safeParse(req.params);
    if (!params.success) {
      res.status(400).json(INVALID_USER_ID);
      return;
    }
    const query = historyQuery.safeParse(req.query);
    if (!query.success) {
      res.status(400).json(INVALID_HISTORY_QUERY);
      return;
    }
    const { userId } = params.data;
    if (!maySeeAll(await relationOf(callerId(req), userId))) {
      res.status(404).json(FRIENDS_ONLY);
      return;
    }
    res.json(await deps.ratings.listUserHistory(userId, query.data));
  });

  // A friend's friends. Only accepted ones: open requests are nobody else's business.
  router.get("/api/users/:userId/friends", deps.requireAuth, async (req, res) => {
    const params = userIdParam.safeParse(req.params);
    if (!params.success) {
      res.status(400).json(INVALID_USER_ID);
      return;
    }
    const { userId } = params.data;
    if (!maySeeAll(await relationOf(callerId(req), userId))) {
      res.status(404).json(FRIENDS_ONLY);
      return;
    }
    const { friends } = await deps.friends.listFor(userId);
    res.json({ friends });
  });

  return router;
}
