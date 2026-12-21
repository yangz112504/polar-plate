import { Router, type RequestHandler } from "express";
import { dayKey } from "../lib/dayKey";
import type { RatingRepository } from "../ratings/ratingRepository";
import { computeStreak } from "../streaks/computeStreak";
import { callerId } from "./authMiddleware";

/**
 * Builds the streak route. The streak is computed on every request from the user's rated days
 * (SystemDesign.md #38): nothing is stored, so rating or deleting a rating is reflected at once.
 * @param deps.ratings Rating repository (rated days).
 * @param deps.requireAuth Middleware that rejects requests without a valid token.
 * @param deps.now Clock; "today" is the server's New York day, never sent by the client.
 */
export function createStreakRoutes(deps: { ratings: RatingRepository; requireAuth: RequestHandler; now: () => Date }): Router {
  const router = Router();

  // The caller's current and longest streak: { current, longest, ratedToday }.
  router.get("/api/users/me/streak", deps.requireAuth, async (req, res) => {
    const days = await deps.ratings.listRatedDays(callerId(req));
    res.json(computeStreak(days, dayKey(deps.now())));
  });

  return router;
}
