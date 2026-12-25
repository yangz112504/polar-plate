import { Router, type RequestHandler } from "express";
import { rateLimit } from "express-rate-limit";
import { z } from "zod";
import { commentJson, threadJson } from "../comments/commentJson";
import type { CommentRepository } from "../comments/commentRepository";
import { MAX_MENTIONS, parseMentions } from "../comments/parseMentions";
import type { PostComment } from "../comments/postComment";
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
  .max(MAX_COMMENT_LENGTH, `Comment must be ${MAX_COMMENT_LENGTH} characters or fewer`)
  // Postgres text can't hold this character; without the check, saving it would be a 500 (same as bioRule).
  .refine((body) => !body.includes("\u0000"), "Comment contains an invalid character");
// parentId is the comment being replied to; leave it out for a top comment.
const postBody = mealKeySchema.extend({ body: commentBody, parentId: z.uuid().optional() });
const commentIdParam = z.object({ commentId: z.uuid() });
// Only the literals 1 and -1: "1" (a string), 0, 2 and objects are all rejected.
const voteBody = z.object({ value: z.union([z.literal(1), z.literal(-1)]) });

/** Same answer for "not yours" and "doesn't exist", so nobody can probe for other users' comments. */
const NOT_FOUND = { message: "Comment not found" };

/**
 * Builds the comment routes (SystemDesign.md #39). Like ratings, a meal is named by hall + meal and the
 * day is always the server's New York day. Every route requires a login.
 * @param deps.comments Comment repository.
 * @param deps.postComment Saves a comment together with the messages it causes.
 * @param deps.meals Meal repository (to look up today's meal when listing).
 * @param deps.requireAuth Middleware that rejects requests without a valid token.
 * @param deps.now Clock (injected so tests can fix the time).
 */
export function createCommentRoutes(deps: {
  comments: CommentRepository;
  postComment: PostComment;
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

  // Post a comment, or a reply (with parentId), on today's meal.
  router.post("/api/comments", commentLimiter, async (req, res) => {
    const parsed = postBody.safeParse(req.body);
    if (!parsed.success) {
      // A length problem or an invalid character ("custom") gets its specific message; anything else (bad hall, wrong types) a generic one.
      const bodyIssue = parsed.error.issues.find((i) => i.path[0] === "body" && ["too_small", "too_big", "custom"].includes(i.code));
      res.status(400).json({ message: bodyIssue?.message ?? "Valid hall, meal, and comment required" });
      return;
    }
    const { hall, meal, body, parentId } = parsed.data;
    if (parseMentions(body).length > MAX_MENTIONS) {
      res.status(400).json({ message: `You can tag at most ${MAX_MENTIONS} people in one comment` });
      return;
    }
    // Only meals served today can be commented on (same rule as ratings), checked before touching the DB.
    const schedule = getSchedule(deps.now());
    if (!schedule.meals.includes(meal)) {
      res.status(400).json({ message: `${meal} is not served today` });
      return;
    }
    const me = callerId(req);
    const created = await deps.postComment(
      { userId: me, serviceDate: schedule.date, hall, mealType: meal, body, parentId: parentId ?? null },
      deps.now(),
    );
    if (!created) {
      // The parent is gone, or belongs to another meal or day.
      res.status(404).json(NOT_FOUND);
      return;
    }
    res.status(201).json(commentJson(created, me));
  });

  // Today's comments for a hall's meal, newest first, each with its replies (oldest first).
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
    res.json({ comments: rows.map((row) => threadJson(row, me)) });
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
