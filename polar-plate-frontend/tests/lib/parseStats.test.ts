import { describe, expect, it } from "vitest";
import { parseStats } from "@/lib/parseStats";

// Step 7: shape check for GET /api/stats/dashboard before the Stats view renders it.
const menu = [
  { category: "Main Course", items: ["Chicken tikka masala"] },
  { category: "Desserts", items: ["Rice pudding"] },
];
const pick = { hall: "Moulton", meal: "Lunch", date: "2026-11-12", average: "4.50", count: 4, items: menu };
const day = (date: string, thorne: number, moulton: number) => ({
  date,
  counts: [
    { hall: "Thorne", count: thorne },
    { hall: "Moulton", count: moulton },
  ],
});
const valid = {
  date: "2026-11-12",
  weekStart: "2026-11-09",
  meals: ["Breakfast", "Lunch", "Dinner"],
  today: [
    { hall: "Thorne", meal: "Lunch", average: "4.50", count: 2 },
    { hall: "Moulton", meal: "Lunch", average: null, count: 0 },
  ],
  week: { mostRated: pick, lowest: { ...pick, items: null }, highest: pick },
  perDay: [day("2026-11-09", 3, 0), day("2026-11-10", 0, 2)],
};

describe("parseStats", () => {
  it("returns a well-formed response as it is (null weekly stats and a null menu allowed)", () => {
    expect(parseStats(valid)).toEqual(valid);
    expect(parseStats({ ...valid, week: { mostRated: null, lowest: null, highest: null } })).not.toBeNull();
  });

  it.each([
    ["not an object", "x"],
    ["null", null],
    ["missing week", { ...valid, week: undefined }],
    ["today is not a list", { ...valid, today: {} }],
    ["a today cell with a numeric average", { ...valid, today: [{ hall: "Thorne", meal: "Lunch", average: 4.5, count: 2 }] }],
    ["a negative count", { ...valid, today: [{ hall: "Thorne", meal: "Lunch", average: null, count: -1 }] }],
    ["a weekly pick without a date", { ...valid, week: { ...valid.week, highest: { ...pick, date: undefined } } }],
    ["a weekly pick without its menu field", { ...valid, week: { ...valid.week, highest: { ...pick, items: undefined } } }],
    ["a menu category without dishes", { ...valid, week: { ...valid.week, highest: { ...pick, items: [{ category: "Soup" }] } } }],
    ["missing perDay", { ...valid, perDay: undefined }],
    ["a day with a negative count", { ...valid, perDay: [day("2026-11-09", -1, 0)] }],
    ["a day without counts", { ...valid, perDay: [{ date: "2026-11-09" }] }],
  ])("returns null for a malformed response: %s", (_name, data) => {
    expect(parseStats(data)).toBeNull();
  });
});
