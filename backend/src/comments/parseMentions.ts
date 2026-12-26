/** Most different people one comment may tag (anti-spam: each tag puts a message in someone's inbox). */
export const MAX_MENTIONS = 5;

/**
 * An @ followed by a valid username (same characters and length as `usernameRule`). The lookbehind skips an
 * @ inside a word, such as an email address; the lookahead refuses a longer name instead of cutting it at 20.
 */
const MENTION = /(?<![A-Za-z0-9_-])@([A-Za-z0-9_-]{3,20})(?![A-Za-z0-9_-])/g;

/**
 * Finds the usernames tagged with @ in a comment. Only looks at the text: whether such users exist is
 * decided when the messages are saved.
 * @param text The comment body.
 * @returns Each name once, without the @, in order of first appearance, with its case kept (usernames are
 * case-sensitive).
 */
export function parseMentions(text: string): string[] {
  return [...new Set([...text.matchAll(MENTION)].map((match) => match[1]))];
}

/**
 * Replaces every @tag in a comment, so a text that leaves the app doesn't name anyone. A name typed without
 * the @ can't be recognized and stays.
 * @param text The comment body.
 * @returns The text with each tag turned into "@student".
 */
export function hideMentions(text: string): string {
  return text.replace(MENTION, "@student");
}
