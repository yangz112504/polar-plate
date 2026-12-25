import { z } from "zod";

/** Longest bio, in characters after trimming. The database enforces it too (`users_bio_length`). */
const BIO_MAX = 160;

/**
 * Checks and cleans a bio: trimmed, at most BIO_MAX characters, and null when nothing is left, so "no bio"
 * is stored in exactly one way.
 */
export const bioRule = z
  .string({ error: "Bio must be text" })
  .trim()
  .max(BIO_MAX, `Bio must be at most ${BIO_MAX} characters`)
  // Postgres text can't hold this character; without the check, saving it would be a 500.
  .refine((bio) => !bio.includes("\u0000"), "Bio contains an invalid character")
  .transform((bio) => bio || null);
