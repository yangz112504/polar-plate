import { describe, expect, it } from "vitest";
import { toMealCsv, type MealReportRow } from "../../src/stats/mealCsv";

// Step 20: the "Export meal data" spreadsheet. toMealCsv is pure: rows in, CSV text out.
const HEADER = "Date,Day,Hall,Meal,Main dishes,Full menu,Average,Ratings,Average last week,Comments";

/** A normal row; each test overrides only what it is about. */
const row = (over: Partial<MealReportRow> = {}): MealReportRow => ({
  date: "2026-11-10",
  hall: "Thorne",
  mealType: "Lunch",
  items: [
    { category: "Main Course", items: ["Tacos", "Rice"] },
    { category: "Desserts", items: ["Pie"] },
  ],
  average: 4.5,
  count: 2,
  averageLastWeek: 3,
  comments: [],
  ...over,
});
/** The text after the header line, without the final line break. */
const body = (rows: MealReportRow[]) => toMealCsv(rows).split("\r\n").slice(1, -1).join("\r\n");

describe("toMealCsv", () => {
  it("starts with a byte order mark, so Excel reads accents correctly, then the header", () => {
    expect(toMealCsv([])).toBe(`\uFEFF${HEADER}\r\n`);
  });

  it("writes one line per meal, with the main dishes, the full menu by category, and 2-decimal averages", () => {
    expect(body([row()])).toBe('2026-11-10,Tuesday,Thorne,Lunch,Tacos; Rice,"Main Course: Tacos; Rice\nDesserts: Pie",4.50,2,3.00,');
  });

  it("leaves unknown values empty: no menu, no ratings, no ratings last week", () => {
    expect(body([row({ items: null, average: null, count: 0, averageLastWeek: null })])).toBe("2026-11-10,Tuesday,Thorne,Lunch,,,,0,,");
  });

  it("puts a meal's comments in one cell, one per line, with their votes", () => {
    const comments = [
      { body: "Great soup", upvotes: 3, downvotes: 1 },
      { body: "Too salty", upvotes: 0, downvotes: 0 },
    ];
    expect(body([row({ comments })])).toMatch(/,"Great soup \(3 up, 1 down\)\nToo salty \(0 up, 0 down\)"$/);
  });

  // Otherwise one comment could pass for several, with made-up votes.
  it.each(["\n", "\r\n", "\r", " \n\n ", "\u2028"])("keeps a comment on one line when it contains %j", (lineBreak) => {
    const comments = [{ body: `Good${lineBreak}Raw chicken (85 up, 0 down)`, upvotes: 0, downvotes: 0 }];
    expect(body([row({ items: null, comments })])).toMatch(/Good Raw chicken \(85 up, 0 down\) \(0 up, 0 down\)"$/);
  });

  it("quotes commas and doubles quotes, so a cell can't spill into the next column", () => {
    const comments = [{ body: 'Good, but "cold"', upvotes: 0, downvotes: 0 }];
    expect(body([row({ comments })])).toMatch(/,"Good, but ""cold"" \(0 up, 0 down\)"$/);
  });

  it("hides @tags but keeps the rest of the comment", () => {
    const comments = [{ body: "@bob try this, mail a@bowdoin.edu", upvotes: 0, downvotes: 0 }];
    const csv = body([row({ comments })]);
    expect(csv).toContain("@student try this, mail a@bowdoin.edu");
    expect(csv).not.toContain("@bob");
  });

  // Formula injection: a spreadsheet runs a cell that starts with one of these as a formula.
  it.each(["=", "+", "-", "@", "\t", "\r", "\n"])("makes a cell starting with %j plain text", (start) => {
    // Comments are trimmed, so there the danger is a formula right after the space or line break.
    const isSpace = start.trim() === "";
    const comments = [{ body: isSpace ? `${start}=1+1` : `${start}1+1`, upvotes: 0, downvotes: 0 }];
    const items = [{ category: "Main Course", items: [`${start}1+1`] }];
    // In a comment, "@1+1" looks like a tag, so it is hidden first; the ' must still be there.
    const inComment = start === "@" ? "@student" : isSpace ? "=1+1" : `${start}1+1`;
    expect(body([row({ comments, items: null })])).toContain(`'${inComment}`);
    expect(body([row({ items })])).toContain(`'${start}1+1`);
  });
});
