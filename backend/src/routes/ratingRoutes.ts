import { Router, type RequestHandler } from "express";
import { z } from "zod";
import { dayKey } from "../lib/dayKey";
import { mealKeySchema } from "../meals/mealKeys";
import type { MealRepository } from "../meals/mealRepository";
import { getSchedule } from "../menus/schedule";
import { noteRule } from "../ratings/noteRule";
import { InvalidScoreError, type RatingRepository } from "../ratings/ratingRepository";
import { callerId, type AuthedRequest } from "./authMiddleware";

// Hall + meal allow-lists are shared with the comment routes (meals/mealKeys.ts).
const mealIdParam = z.object({ mealId: z.uuid() });
const noteBody = z.object({ note: noteRule });
const rateBody = mealKeySchema.extend({ rating: z.number() });

/** What a client sees for a bad score; says what is allowed instead of a generic "invalid input". */
const SCORE_MESSAGE = "Rating must be between 0.5 and 5.0 in steps of 0.5";

/** Formats an average the way the old API did: 2-decimal string, or the number 0 when unrated. */
function formatAverage(average: number | null): string | 0 {
  return average === null ? 0 : average.toFixed(2);
}

/**
 * Builds the rating routes. A meal is identified by hall + meal name; the day is always
 * the server's current New York day, so each route translates that into a `meals` row.
 * @param deps.ratings Rating repository.
 * @param deps.meals Meal repository.
 * @param deps.requireAuth Middleware that rejects requests without a valid token.
 * @param deps.now Clock (injected so tests can fix the time).
 */
export function createRatingRoutes(deps: {
  ratings: RatingRepository;
  meals: MealRepository;
  requireAuth: RequestHandler;
  now: () => Date;
}): Router {
  const router = Router();
  router.use("/api/ratings", deps.requireAuth);

  // Submit or update the caller's rating for today's meal, then return fresh stats.
  router.post("/api/ratings", async (req, res) => {
    const body = rateBody.safeParse(req.body);
    if (!body.success) {
      // If only the rating field is wrong (missing, not a number), say what a valid rating is.
      const onlyRatingWrong = body.error.issues.every((issue) => issue.path[0] === "rating");
      res.status(400).json({ message: onlyRatingWrong ? SCORE_MESSAGE : "Valid hall, meal, and rating required" });
      return;
    }
    const { hall, meal, rating } = body.data;
    // Only meals served today can be rated (no Lunch on a Saturday), so the schedule is the single
    // source of truth for both the tabs and what may be rated. Checked before touching the DB.
    const schedule = getSchedule(deps.now());
    if (!schedule.meals.includes(meal)) {
      res.status(400).json({ message: `${meal} is not served today` });
      return;
    }
    const { userId } = (req as AuthedRequest).user;
    try {
      // One database round trip: meal, rating and the new average are all handled by a single statement.
      const { created, average, count } = await deps.ratings.rateMeal({
        userId,
        serviceDate: schedule.date,
        hall,
        mealType: meal,
        score: rating,
      });
      res.json({
        message: "Rating saved",
        avgRating: formatAverage(average),
        totalRatings: count,
        updated: !created,
        userRating: rating,
      });
    } catch (err) {
      if (err instanceof InvalidScoreError) {
        res.status(400).json({ message: SCORE_MESSAGE });
        return;
      }
      throw err;
    }
  });

  // Save the private note on the caller's own rating, for any day's meal; an empty one removes it.
  router.put("/api/ratings/:mealId/note", async (req, res) => {
    const params = mealIdParam.safeParse(req.params);
    if (!params.success) {
      res.status(400).json({ message: "Invalid meal id" });
      return;
    }
    const body = noteBody.safeParse(req.body);
    if (!body.success) {
      res.status(400).json({ message: body.error.issues[0].message });
      return;
    }
    const { mealId } = params.data;
    const { note } = body.data;
    if (!(await deps.ratings.setNote(callerId(req), mealId, note))) {
      res.status(404).json({ message: "You have not rated this meal" });
      return;
    }
    res.json({ mealId, note });
  });

  // Delete the caller's own rating for any meal (used by the history menu). Also removes their favorite.
  router.delete("/api/ratings/:mealId", async (req, res) => {
    const params = mealIdParam.safeParse(req.params);
    if (!params.success) {
      res.status(400).json({ message: "Invalid meal id" });
      return;
    }
    const deleted = await deps.ratings.deleteRating(callerId(req), params.data.mealId);
    if (!deleted) {
      res.status(404).json({ message: "You have not rated this meal" });
      return;
    }
    res.json({ mealId: params.data.mealId, deleted: true });
  });

  // The caller's own rating. Declared before the /:hall/:meal routes for clarity.
  router.get("/api/ratings/user", async (req, res) => {
    const query = mealKeySchema.safeParse(req.query);
    if (!query.success) {
      res.status(400).json({ message: "Valid hall and meal required" });
      return;
    }
    const found = await deps.meals.findMeal(dayKey(deps.now()), query.data.hall, query.data.meal);
    const userRating = found ? await deps.ratings.findUserRating((req as AuthedRequest).user.userId, found.id) : null;
    res.json({ userRating });
  });

  // Everyone's ratings for today's meal, highest first. isMine and isFriend let the page tag the caller's
  // own row ("You") and their friends' ("Friend").
  router.get("/api/ratings/:hall/:meal/all", async (req, res) => {
    const params = mealKeySchema.safeParse(req.params);
    if (!params.success) {
      res.status(400).json({ message: "Invalid hall or meal" });
      return;
    }
    const found = await deps.meals.findMeal(dayKey(deps.now()), params.data.hall, params.data.meal);
    const me = callerId(req);
    const rows = found ? await deps.ratings.listRatingsForMeal(found.id, me) : [];
    res.json({
      ratings: rows.map((r) => ({
        _id: r.id,
        rating: r.score,
        // The id is for the link to the rater's profile.
        user: { id: r.userId, username: r.username },
        isMine: r.userId === me,
        isFriend: r.isFriend,
      })),
    });
  });

  // Average and count for today's meal.
  router.get("/api/ratings/:hall/:meal", async (req, res) => {
    const params = mealKeySchema.safeParse(req.params);
    if (!params.success) {
      res.status(400).json({ message: "Invalid hall or meal" });
      return;
    }
    const found = await deps.meals.findMeal(dayKey(deps.now()), params.data.hall, params.data.meal);
    const stats = found ? await deps.ratings.getMealStats(found.id) : { average: null, count: 0 };
    res.json({ avgRating: formatAverage(stats.average), totalRatings: stats.count });
  });

  return router;
}
