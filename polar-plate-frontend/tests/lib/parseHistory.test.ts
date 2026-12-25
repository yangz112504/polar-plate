import { describe, expect, it } from "vitest";
import { parseHistory } from "@/lib/parseHistory";

const entry = {
  ratingId: "3f2b8c1e-0000-4000-8000-0000000000aa",
  commentCount: 2,
  mealId: "3f2b8c1e-0000-4000-8000-000000000001",
  serviceDate: "2026-11-12",
  hall: "Thorne",
  mealType: "Lunch",
  items: [{ category: "Grill", items: ["Burger"] }],
  score: 4.5,
  ratedAt: "2026-11-12T17:03:00.000Z",
  isFavorite: true,
};

describe("parseHistory", () => {
  it("returns well-formed entries and the total as they are", () => {
    expect(parseHistory({ entries: [entry], total: 7 })).toEqual({ entries: [entry], total: 7 });
  });

  it("accepts a meal with no stored menu (items null)", () => {
    expect(parseHistory({ entries: [{ ...entry, items: null }], total: 1 }).entries).toHaveLength(1);
  });

  // Step 14: your own history sends a note (or null); the profile route leaves the field out.
  it("keeps the private note, and accepts entries with no note or without the field", () => {
    const entries = [{ ...entry, note: "Get the soup." }, { ...entry, note: null }, entry];
    expect(parseHistory({ entries, total: 3 }).entries).toEqual(entries);
  });

  it("drops a malformed entry but keeps the good ones", () => {
    const bad = { ...entry, score: "high" };
    expect(parseHistory({ entries: [bad, entry], total: 2 }).entries).toEqual([entry]);
  });

  it.each([null, undefined, "x", 5, [], {}, { entries: "no", total: 1 }, { entries: [], total: -1 }, { entries: [], total: "3" }])(
    "returns an empty history for a response of the wrong shape: %j",
    (data) => {
      expect(parseHistory(data)).toEqual({ entries: [], total: 0 });
    },
  );
});
