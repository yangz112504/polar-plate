/**
 * "1 rating" / "4 ratings".
 * @param count Number of ratings.
 * @returns The count with the right word.
 */
export function ratingsLabel(count: number): string {
  return `${count} ${count === 1 ? "rating" : "ratings"}`;
}

/**
 * Turns a 'YYYY-MM-DD' day into a local Date at midnight. Uses the local-time constructor (like
 * `formatLongDate`) so the browser's time zone can never move the date by a day.
 * @param isoDate The day.
 * @returns The Date.
 */
function localDay(isoDate: string): Date {
  const [y, m, d] = isoDate.split("-").map(Number);
  return new Date(y, m - 1, d);
}

/**
 * Formats a day as "Thu, Nov 12" (the receipts).
 * @param isoDate The day, 'YYYY-MM-DD'.
 * @returns The short date.
 */
export function formatShortDate(isoDate: string): string {
  return localDay(isoDate).toLocaleDateString("en-US", { weekday: "short", month: "short", day: "numeric" });
}

/**
 * Formats a day as its short weekday name, "Thu" (the chart's axis and table).
 * @param isoDate The day, 'YYYY-MM-DD'.
 * @returns The weekday.
 */
export function formatWeekday(isoDate: string): string {
  return localDay(isoDate).toLocaleDateString("en-US", { weekday: "short" });
}
