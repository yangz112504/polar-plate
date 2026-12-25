/**
 * A complete tag: @ plus a valid username (3-20 characters). Same pattern as the backend's
 * `parseMentions`, so what is shown in bold is what the server treats as a tag. The lookbehind skips emails.
 */
const MENTION = /(?<![A-Za-z0-9_-])@[A-Za-z0-9_-]{3,20}(?![A-Za-z0-9_-])/g;
/** A tag still being typed: it must end exactly at the caret, and needs 2 characters (the search's minimum). */
const TYPING = /(?<![A-Za-z0-9_-])@([A-Za-z0-9_-]{2,20})$/;

/**
 * Whether a username can be tagged. Some older accounts can't: "@john.smith" would be read as "@john".
 * @param username An existing username.
 */
export function isTaggable(username: string): boolean {
  return /^[A-Za-z0-9_-]{3,20}$/.test(username);
}

/** The tag being typed: where its @ is, and the letters between the @ and the caret. */
export type ActiveMention = { start: number; query: string };

/**
 * Finds the tag being typed at the caret.
 * @param text The whole draft.
 * @param caret Caret position in the draft.
 * @returns The tag, or null if the caret isn't right behind an @ and 2-20 username characters.
 */
export function findActiveMention(text: string, caret: number): ActiveMention | null {
  const match = TYPING.exec(text.slice(0, caret));
  return match ? { start: match.index, query: match[1] } : null;
}

/**
 * Replaces the tag at the caret with a picked username, including any leftover letters after the caret, and
 * leaves the caret behind one space so the user can go on typing.
 * @param text The whole draft.
 * @param caret Caret position, inside or right behind the tag.
 * @param username The picked username.
 * @returns The new draft and caret position (both unchanged if there is no tag at the caret).
 */
export function insertMention(text: string, caret: number, username: string): { text: string; caret: number } {
  const active = findActiveMention(text, caret);
  if (!active) return { text, caret };
  const before = `${text.slice(0, active.start)}@${username} `;
  // Drop the rest of the half-typed name and one existing space, since `before` already ends with one.
  const after = text.slice(caret).replace(/^[A-Za-z0-9_-]*/, "").replace(/^ /, "");
  return { text: before + after, caret: before.length };
}

/**
 * Cuts a comment into plain text and tags, in order, so tags can be styled without ever building HTML.
 * @param text The comment body.
 * @returns The parts; joining their texts gives the body back.
 */
export function splitMentions(text: string): { text: string; isMention: boolean }[] {
  const parts: { text: string; isMention: boolean }[] = [];
  let end = 0;
  for (const match of text.matchAll(MENTION)) {
    if (match.index > end) parts.push({ text: text.slice(end, match.index), isMention: false });
    parts.push({ text: match[0], isMention: true });
    end = match.index + match[0].length;
  }
  if (end < text.length) parts.push({ text: text.slice(end), isMention: false });
  return parts;
}
