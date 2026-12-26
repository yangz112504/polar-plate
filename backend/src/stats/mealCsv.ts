import { hideMentions } from "../comments/parseMentions";
import type { MenuCategory } from "../db/schema";

/** A campus comment as the export shows it: the text and its votes, never who wrote it. */
export type ReportComment = { body: string; upvotes: number; downvotes: number };

/** One meal in the export (Step 20). */
export type MealReportRow = {
  /** The meal's day, 'YYYY-MM-DD'. */
  date: string;
  hall: string;
  mealType: string;
  /** The saved menu, or null when none was saved. */
  items: MenuCategory[] | null;
  /** Null when nobody rated the meal. */
  average: number | null;
  count: number;
  /** Average of the same hall, weekday and meal one week earlier, or null. */
  averageLastWeek: number | null;
  /** In the order they should appear. */
  comments: ReportComment[];
};

const HEADER = ["Date", "Day", "Hall", "Meal", "Main dishes", "Full menu", "Average", "Ratings", "Average last week", "Comments"];

/** Tells Excel the file is UTF-8; without it, accents such as the one in "jalapeño" come out garbled. */
const BYTE_ORDER_MARK = "\uFEFF";

const weekdayFormat = new Intl.DateTimeFormat("en-US", { weekday: "long", timeZone: "UTC" });

/**
 * Makes one value safe to put in a CSV line. Two separate dangers:
 * - a spreadsheet runs a cell starting with = + - @ (or a tab or line break before them) as a formula, and
 *   comments are written by students (*formula injection*). A leading ' makes it plain text;
 * - a comma, quote or line break would end the cell early, so such values are quoted.
 * @param value The cell's text.
 * @returns The text to write between two commas.
 */
function toCell(value: string): string {
  const text = /^[=+\-@\t\r\n]/.test(value) ? `'${value}` : value;
  return /[",\r\n]/.test(text) ? `"${text.replaceAll('"', '""')}"` : text;
}

/**
 * Puts a comment on one line, so it can't pass for several comments with made-up votes.
 * @param text The comment body.
 * @returns The trimmed text, with each line break and the spaces around it turned into one space. Trimmed so that
 *   `toCell` sees the first real character.
 */
function toOneLine(text: string): string {
  // Besides \r and \n, these are the rarer characters that some programs also show as a new line.
  return text.replace(/\s*[\r\n\v\f\u0085\u2028\u2029]\s*/g, " ").trim();
}

/**
 * Formats an average for the file.
 * @param average The raw average, or null.
 * @returns 2 decimals ("4.50"), or an empty text when there is none, so it isn't mistaken for a 0.
 */
function formatAverage(average: number | null): string {
  return average === null ? "" : average.toFixed(2);
}

/**
 * Turns meals into the text of a CSV file that opens in Excel, Numbers and Google Sheets. Pure function.
 * Menus and comments are lists, so each goes in one cell with a line per category or comment. That keeps the
 * file at one line per meal, which can be sorted and filtered. @tags in comments are hidden here.
 * @param rows The meals, in the order they should appear.
 * @returns The whole file: byte order mark, header, then one line per meal.
 */
export function toMealCsv(rows: MealReportRow[]): string {
  const lines = rows.map((row) => {
    const menu = row.items ?? [];
    // "Main Course" is Bowdoin's own name; the frontend picks main dishes the same way (lib/mainDishes.ts).
    const mainDishes = menu.filter((c) => c.category.toLowerCase() === "main course").flatMap((c) => c.items);
    return [
      row.date,
      weekdayFormat.format(new Date(`${row.date}T00:00:00Z`)),
      row.hall,
      row.mealType,
      mainDishes.join("; "),
      menu.map((c) => `${c.category}: ${c.items.join("; ")}`).join("\n"),
      formatAverage(row.average),
      String(row.count),
      formatAverage(row.averageLastWeek),
      row.comments.map((c) => `${toOneLine(hideMentions(c.body))} (${c.upvotes} up, ${c.downvotes} down)`).join("\n"),
    ];
  });
  return BYTE_ORDER_MARK + [HEADER, ...lines].map((cells) => `${cells.map(toCell).join(",")}\r\n`).join("");
}
