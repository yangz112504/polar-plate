import { Router, type RequestHandler } from "express";
import { z } from "zod";
import type { FavoriteRepository } from "../favorites/favoriteRepository";
import type { RatingRepository } from "../ratings/ratingRepository";
import { callerId } from "./authMiddleware";

/** A non-negative whole number sent as a query string ("abc", "-1" and "1.5" are rejected). */
const wholeNumber = z.string().regex(/^\d+$/).transform(Number);

/** Sort and paging options of a rating history; the profile page's history uses the same ones. */
export const historyQuery = z.object({
  sort: z.enum(["newest", "oldest", "highest", "lowest"]).default("newest"),
  limit: wholeNumber.pipe(z.number().min(1).max(100)).default(30),
  offset: wholeNumber.default(0),
});
/** The 400 answer when they are invalid. */
export const INVALID_HISTORY_QUERY = { message: "Invalid sort, limit (1-100) or offset (0 or more)" };
const mealIdParam = z.object({ mealId: z.uuid() });
/**
 * Builds the history and favorites routes. Every route is behind `requireAuth` and only ever
 * touches the logged-in user's own rows (the user id comes from the token, never from the URL).
 * @param deps.ratings Rating repository (history query).
 * @param deps.favorites Favorite repository.
 * @param deps.requireAuth Middleware that rejects requests without a valid token.
 */
export function createHistoryRoutes(deps: {
  ratings: RatingRepository;
  favorites: FavoriteRepository;
  requireAuth: RequestHandler;
}): Router {
  const router = Router();
  router.use("/api/users/me/history", deps.requireAuth);
  router.use("/api/favorites", deps.requireAuth);

  // The caller's rating history, one page at a time. The only route that sends private notes.
  router.get("/api/users/me/history", async (req, res) => {
    const query = historyQuery.safeParse(req.query);
    if (!query.success) {
      res.status(400).json(INVALID_HISTORY_QUERY);
      return;
    }
    const userId = callerId(req);
    res.json(await deps.ratings.listUserHistory(userId, { ...query.data, withNotes: true }));
  });

  // Favorite (pin) a meal the caller has rated; at most 3. Idempotent.
  router.put("/api/favorites/:mealId", async (req, res) => {
    const params = mealIdParam.safeParse(req.params);
    if (!params.success) {
      res.status(400).json({ message: "Invalid meal id" });
      return;
    }
    const { mealId } = params.data;
    const result = await deps.favorites.add(callerId(req), mealId);
    if (result === "not_rated") {
      res.status(404).json({ message: "You have not rated this meal" });
      return;
    }
    if (result === "full") {
      res.status(409).json({ message: "You can have up to 3 favorites; remove one first" });
      return;
    }
    res.json({ mealId, isFavorite: true });
  });

  // Unfavorite. Fine if it was not a favorite.
  router.delete("/api/favorites/:mealId", async (req, res) => {
    const params = mealIdParam.safeParse(req.params);
    if (!params.success) {
      res.status(400).json({ message: "Invalid meal id" });
      return;
    }
    await deps.favorites.remove(callerId(req), params.data.mealId);
    res.json({ mealId: params.data.mealId, isFavorite: false });
  });

  return router;
}
