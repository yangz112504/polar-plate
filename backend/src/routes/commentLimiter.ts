import { rateLimit, type RateLimitRequestHandler } from "express-rate-limit";
import type { AuthedRequest } from "./authMiddleware";

/** How many comments one user may post per window (anti-spam). */
const COMMENT_LIMIT = 5;
const COMMENT_WINDOW_MS = 60_000;

/**
 * Builds a limiter for a route that posts comments; it must run after `requireAuth`. Counted per user id, not
 * per IP: students on the same dorm wifi share an IP. Each call makes its own counters, so every createApp()
 * starts fresh, and comments on meals and on ratings are counted apart. In memory: resets on restart and
 * isn't shared between servers; at scale use a shared store such as Redis.
 * @returns Middleware that answers 429 with a message once the limit is reached.
 */
export function createCommentLimiter(): RateLimitRequestHandler {
  return rateLimit({
    windowMs: COMMENT_WINDOW_MS,
    limit: COMMENT_LIMIT,
    keyGenerator: (req) => (req as AuthedRequest).user.userId,
    standardHeaders: true,
    legacyHeaders: false,
    message: { message: "You're commenting too fast. Try again in a minute." },
  });
}
