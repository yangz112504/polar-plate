import { z } from "zod";

/** Longest comment allowed, in characters (also a CHECK on both comment tables). */
const MAX_COMMENT_LENGTH = 500;

/**
 * Checks and cleans the text of a comment, on a meal or on a rating.
 * trim() runs before the length checks, so "   " counts as empty and surrounding spaces don't use up the limit.
 */
export const commentBody = z
  .string()
  .trim()
  .min(1, "Comment can't be empty")
  .max(MAX_COMMENT_LENGTH, `Comment must be ${MAX_COMMENT_LENGTH} characters or fewer`)
  // Postgres text can't hold this character; without the check, saving it would be a 500 (same as bioRule).
  .refine((body) => !body.includes("\u0000"), "Comment contains an invalid character");

/**
 * Picks the message for a refused comment: a length problem or an invalid character ("custom") in `body` gets
 * its specific message, anything else (a missing field, wrong types) the generic one.
 * @param error The validation error of a request whose text field is called `body`.
 * @param fallback The generic message.
 */
export function commentErrorMessage(error: z.ZodError, fallback: string): string {
  const issue = error.issues.find((i) => i.path[0] === "body" && ["too_small", "too_big", "custom"].includes(i.code));
  return issue?.message ?? fallback;
}
