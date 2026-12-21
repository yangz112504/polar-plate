import { Router, type RequestHandler } from "express";
import { rateLimit } from "express-rate-limit";
import { z } from "zod";
import type { CommentRepository, CommentRow } from "../comments/commentRepository";
import { dayKey } from "../lib/dayKey";
import { mealKeySchema } from "../meals/mealKeys";
import type { MealRepository } from "../meals/mealRepository";
import { getSchedule } from "../menus/schedule";
import { callerId, type AuthedRequest } from "./authMiddleware";

/** Longest comment allowed, in characters (also a CHECK on the comments table). */
export const MAX_COMMENT_LENGTH = 500;
/** How many comments one user may post per window (anti-spam). */
const COMMENT_LIMIT = 5;
const COMMENT_WINDOW_MS = 60_000;

// Hall + meal allow-lists are shared with the rating routes (meals/mealKeys.ts).
// trim() runs before the length checks, so "   " counts as empty and surrounding spaces don't use up the limit.
const commentBody = z
  .string()
  .trim()
  .min(1, "Comment can't be empty")
  .max(MAX_COMMENT_LENGTH, `Comment must be ${MAX_COMMENT_LENGTH} characters or fewer`);
const postBody = mealKeySchema.extend({ body: commentBody });
const commentIdParam = z.object({ commentId: z.uuid() });
// Only the literals 1 and -1: "1" (a string), 0, 2 and objects are all rejected.
const voteBody = z.object({ value: z.union([z.literal(1), z.literal(-1)]) });

/** Same answer for "not yours" and "doesn't exist", so nobody can probe for other users' comments. */
const NOT_FOUND = { message: "Comment not found" };

/**
 * Shapes a comment for the API: the author as an object (their id is needed for the avatar color,
 * SystemDesign.md #30/#39) plus `isMine` for the viewer.
 * @param row Comment from the repository.
 * @param viewerId The caller's user id.
 */
function toApi(row: CommentRow, viewerId: string) {
  return {
    id: row.id,
    body: row.body,
    createdAt: row.createdAt,
    author: { id: row.authorId, username: row.username },
    upvotes: row.upvotes,
    downvotes: row.downvotes,
    myVote: row.myVote,
    isMine: row.authorId === viewerId,
  };
}

/**
 * Builds the comment routes (SystemDesign.md #39). Like ratings, a meal is named by hall + meal and the
 * day is always the server's New York day. Every route requires a login.
 * @param deps.comments Comment repository.
 * @param deps.meals Meal repository (to find or create today's meal row).
 * @param deps.requireAuth Middleware that rejects requests without a valid token.
 * @param deps.now Clock (injected so tests can fix the time).
 */
export function createCommentRoutes(deps: {
  comments: CommentRepository;
  meals: MealRepository;
  requireAuth: RequestHandler;
  now: () => Date;
}): Router {
  const router = Router();
  router.use("/api/comments", deps.requireAuth);

  // Counted per user id, not per IP: the route is behind requireAuth, and students on the same dorm wifi
  // share an IP. Built here so each createApp() gets its own counters. In memory: resets on restart and
  // isn't shared between servers; at scale use a shared store such as Redis.
  const commentLimiter = rateLimit({
    windowMs: COMMENT_WINDOW_MS,
    limit: COMMENT_LIMIT,
    keyGenerator: (req) => (req as AuthedRequest).user.userId,
    standardHeaders: true,
    legacyHeaders: false,
    message: { message: "You're commenting too fast. Try again in a minute." },
  });

  // Post a comment on today's meal.
  router.post("/api/comments", commentLimiter, async (req, res) => {
    const parsed = postBody.safeParse(req.body);
    if (!parsed.success) {
      // A length problem gets its specific message; anything else (bad hall, wrong types) a generic one.
      const bodyIssue = parsed.error.issues.find((i) => i.path[0] === "body" && (i.code === "too_small" || i.code === "too_big"));
      res.status(400).json({ message: bodyIssue?.message ?? "Valid hall, meal, and comment required" });
      return;
    }
    const { hall, meal, body } = parsed.data;
    // Only meals served today can be commented on (same rule as ratings), checked before touching the DB.
    const schedule = getSchedule(deps.now());
    if (!schedule.meals.includes(meal)) {
      res.status(400).json({ message: `${meal} is not served today` });
      return;
    }
    const me = callerId(req);
    const mealId = await deps.meals.ensureMeal(schedule.date, hall, meal);
    const created = await deps.comments.addComment(me, mealId, body);
    res.status(201).json(toApi(created, me));
  });

  // Today's comments for a hall's meal, newest first.
  router.get("/api/comments/:hall/:meal", async (req, res) => {
    const params = mealKeySchema.safeParse(req.params);
    if (!params.success) {
      res.status(400).json({ message: "Invalid hall or meal" });
      return;
    }
    const me = callerId(req);
    // A read never creates a meal row: no row simply means no comments yet.
    const found = await deps.meals.findMeal(dayKey(deps.now()), params.data.hall, params.data.meal);
    const rows = found ? await deps.comments.listForMeal(found.id, me) : [];
    res.json({ comments: rows.map((row) => toApi(row, me)) });
  });

  // Delete one of the caller's own comments (its votes go with it).
  router.delete("/api/comments/:commentId", async (req, res) => {
    const params = commentIdParam.safeParse(req.params);
    if (!params.success) {
      res.status(400).json({ message: "Invalid comment id" });
      return;
    }
    const deleted = await deps.comments.deleteOwn(callerId(req), params.data.commentId);
    if (!deleted) {
      res.status(404).json(NOT_FOUND);
      return;
    }
    res.json({ id: params.data.commentId, deleted: true });
  });

  // Set the caller's vote (1 = up, -1 = down). Idempotent: the client sends the state it wants, not "toggle".
  router.put("/api/comments/:commentId/vote", async (req, res) => {
    const params = commentIdParam.safeParse(req.params);
    const body = voteBody.safeParse(req.body);
    if (!params.success || !body.success) {
      res.status(400).json({ message: params.success ? "Vote must be 1 or -1" : "Invalid comment id" });
      return;
    }
    const summary = await deps.comments.setVote(callerId(req), params.data.commentId, body.data.value);
    if (!summary) {
      res.status(404).json(NOT_FOUND);
      return;
    }
    res.json(summary);
  });

  // Remove the caller's vote. Harmless if they had none.
  router.delete("/api/comments/:commentId/vote", async (req, res) => {
    const params = commentIdParam.safeParse(req.params);
    if (!params.success) {
      res.status(400).json({ message: "Invalid comment id" });
      return;
    }
    const summary = await deps.comments.removeVote(callerId(req), params.data.commentId);
    if (!summary) {
      res.status(404).json(NOT_FOUND);
      return;
    }
    res.json(summary);
  });

  return router;
}
