import { z } from "zod";

/** Longest private note, in characters after trimming. The database enforces it too (`ratings_note_length`). */
const NOTE_MAX = 500;

/**
 * Checks and cleans a private note: trimmed, at most NOTE_MAX characters, and null when nothing is left, so
 * "no note" is stored in exactly one way.
 */
export const noteRule = z
  .string({ error: "Note must be text" })
  .trim()
  .max(NOTE_MAX, `Note must be at most ${NOTE_MAX} characters`)
  // Postgres text can't hold this character; without the check, saving it would be a 500 (same as bioRule).
  .refine((note) => !note.includes("\u0000"), "Note contains an invalid character")
  .transform((note) => note || null);
