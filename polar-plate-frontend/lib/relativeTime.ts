/**
 * Formats how long ago something happened, in the short style comments use: "just now", "5 min ago",
 * "3 hr ago", "2 days ago". Rounds down, so 5½ minutes reads "5 min ago".
 * @param iso When it happened (an ISO 8601 timestamp, as the API sends it).
 * @param now The current time; injectable so tests don't depend on the real clock.
 * @returns The phrase, "just now" for anything under a minute (also a time slightly in the future, which
 *          happens when the phone's clock is behind the server's), or "" for an unreadable date.
 */
export function relativeTime(iso: string, now: Date = new Date()): string {
  const then = new Date(iso).getTime();
  if (Number.isNaN(then)) return "";
  const minutes = Math.floor((now.getTime() - then) / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes} min ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 24) return `${hours} hr ago`;
  const days = Math.floor(hours / 24);
  return days === 1 ? "1 day ago" : `${days} days ago`;
}
