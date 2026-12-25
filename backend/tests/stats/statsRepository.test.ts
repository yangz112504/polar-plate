import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { createTestDb } from "../helpers/testDb";
import { resetDb } from "../helpers/resetDb";
import { insertMeal } from "../helpers/insertMeal";
import { createUserRepository } from "../../src/users/userRepository";
import { createRatingRepository } from "../../src/ratings/ratingRepository";
import { createStatsRepository } from "../../src/stats/statsRepository";

// Step 7: everyone's stats for the dashboard. Computed on request with aggregate SQL (SystemDesign.md #36).
const { db, close } = createTestDb();
const users = createUserRepository(db);
const ratings = createRatingRepository(db);
const stats = createStatsRepository(db);

// The week of Mon 2026-11-09 .. Sun 2026-11-15.
const FROM = "2026-11-09";
const TO = "2026-11-15";
const MIN_VOTES = 3;

let userIds: string[];

beforeEach(async () => {
  await resetDb(db);
  userIds = [];
  for (let i = 0; i < 6; i++) {
    userIds.push((await users.createUser({ username: `user${i}`, email: `u${i}@example.com`, password: "h" })).id);
  }
});
afterAll(() => close());

/**
 * Rates one meal with the given scores, one score per user (user0 gets the first score, and so on).
 * @returns The meal id.
 */
async function rateMeal(serviceDate: string, hall: string, mealType: string, scores: number[]): Promise<string> {
  let mealId = "";
  for (let i = 0; i < scores.length; i++) {
    mealId = (await ratings.rateMeal({ userId: userIds[i], serviceDate, hall, mealType, score: scores[i] })).mealId;
  }
  return mealId;
}

describe("statsRepository.weekSummary", () => {
  it("returns null for every stat when nobody rated anything this week", async () => {
    expect(await stats.weekSummary(FROM, TO, MIN_VOTES)).toEqual({ mostRated: null, lowest: null, highest: null });
  });

  it("most rated = the meal with the most votes, across both halls", async () => {
    await rateMeal("2026-11-10", "Thorne", "Lunch", [5, 5]);
    const moulton = await rateMeal("2026-11-11", "Moulton", "Dinner", [2, 3, 4]);
    const { mostRated } = await stats.weekSummary(FROM, TO, MIN_VOTES);
    expect(mostRated).toEqual({ mealId: moulton, hall: "Moulton", mealType: "Dinner", date: "2026-11-11", average: 3, count: 3, items: null });
  });

  it("most rated needs no minimum: a single vote can be the most rated meal", async () => {
    await rateMeal("2026-11-10", "Thorne", "Lunch", [4]);
    expect((await stats.weekSummary(FROM, TO, MIN_VOTES)).mostRated?.count).toBe(1);
  });

  it("most rated tie on votes: the higher average wins, then the newer day", async () => {
    await rateMeal("2026-11-10", "Thorne", "Lunch", [3, 3]);
    const better = await rateMeal("2026-11-10", "Moulton", "Lunch", [4, 4]);
    expect((await stats.weekSummary(FROM, TO, MIN_VOTES)).mostRated?.mealId).toBe(better);

    const newer = await rateMeal("2026-11-12", "Thorne", "Dinner", [4, 4]);
    expect((await stats.weekSummary(FROM, TO, MIN_VOTES)).mostRated?.mealId).toBe(newer);
  });

  it("lowest and highest average only count meals with at least minVotes ratings", async () => {
    await rateMeal("2026-11-10", "Thorne", "Lunch", [0.5, 0.5]); // too few votes to be "lowest"
    await rateMeal("2026-11-10", "Moulton", "Lunch", [5, 5]); // too few votes to be "highest"
    const low = await rateMeal("2026-11-11", "Thorne", "Dinner", [2, 2, 3]);
    const high = await rateMeal("2026-11-12", "Moulton", "Dinner", [4, 4.5, 5]);
    const { lowest, highest } = await stats.weekSummary(FROM, TO, MIN_VOTES);
    expect(lowest).toEqual({ mealId: low, hall: "Thorne", mealType: "Dinner", date: "2026-11-11", average: expect.closeTo(7 / 3, 5), count: 3, items: null });
    expect(highest).toEqual({ mealId: high, hall: "Moulton", mealType: "Dinner", date: "2026-11-12", average: 4.5, count: 3, items: null });
  });

  it("lowest and highest are null when no meal has enough votes", async () => {
    await rateMeal("2026-11-10", "Thorne", "Lunch", [1, 5]);
    const summary = await stats.weekSummary(FROM, TO, MIN_VOTES);
    expect(summary.lowest).toBeNull();
    expect(summary.highest).toBeNull();
    expect(summary.mostRated).not.toBeNull();
  });

  it("when only one meal qualifies it is both the lowest and the highest", async () => {
    const only = await rateMeal("2026-11-10", "Thorne", "Lunch", [3, 3, 3]);
    const { lowest, highest } = await stats.weekSummary(FROM, TO, MIN_VOTES);
    expect(lowest?.mealId).toBe(only);
    expect(highest?.mealId).toBe(only);
  });

  it("average tie: the meal with more votes wins, then the newer day", async () => {
    await rateMeal("2026-11-10", "Thorne", "Lunch", [2, 2, 2]);
    const moreVotes = await rateMeal("2026-11-10", "Moulton", "Lunch", [2, 2, 2, 2]);
    expect((await stats.weekSummary(FROM, TO, MIN_VOTES)).lowest?.mealId).toBe(moreVotes);

    const newer = await rateMeal("2026-11-13", "Thorne", "Dinner", [2, 2, 2, 2]);
    expect((await stats.weekSummary(FROM, TO, MIN_VOTES)).lowest?.mealId).toBe(newer);
  });

  it("includes the first and last day of the range and ignores meals outside it", async () => {
    await rateMeal("2026-11-08", "Thorne", "Dinner", [1, 1, 1, 1, 1, 1]); // Sunday of last week
    await rateMeal("2026-11-16", "Thorne", "Lunch", [5, 5, 5, 5, 5, 5]); // Monday of next week
    const monday = await rateMeal(FROM, "Thorne", "Breakfast", [2, 2, 2]);
    const sunday = await rateMeal(TO, "Moulton", "Dinner", [4, 4, 4]);
    const summary = await stats.weekSummary(FROM, TO, MIN_VOTES);
    expect(summary.lowest?.mealId).toBe(monday);
    expect(summary.highest?.mealId).toBe(sunday);
    expect(summary.mostRated?.count).toBe(3);
  });

  it("a deleted rating no longer counts", async () => {
    const mealId = await rateMeal("2026-11-10", "Thorne", "Lunch", [1, 4, 4]);
    await ratings.deleteRating(userIds[0], mealId);
    const summary = await stats.weekSummary(FROM, TO, MIN_VOTES);
    expect(summary.mostRated).toMatchObject({ mealId, average: 4, count: 2 });
    expect(summary.lowest).toBeNull();
  });

  it("ignores meals that exist but have no ratings", async () => {
    await insertMeal(db, "2026-11-10", "Thorne", "Lunch");
    expect(await stats.weekSummary(FROM, TO, MIN_VOTES)).toEqual({ mostRated: null, lowest: null, highest: null });
  });

  it("each pick carries the meal's saved menu, so the receipt can list its dishes", async () => {
    const menu = [
      { category: "Main Course", items: ["Braised short ribs", "Garlic mashed potatoes"] },
      { category: "Desserts", items: ["Apple crisp"] },
    ];
    await insertMeal(db, "2026-11-10", "Thorne", "Dinner", menu);
    await rateMeal("2026-11-10", "Thorne", "Dinner", [5, 4.5, 5]);
    const summary = await stats.weekSummary(FROM, TO, MIN_VOTES);
    expect(summary.mostRated?.items).toEqual(menu);
    expect(summary.highest?.items).toEqual(menu);
    expect(summary.lowest?.items).toEqual(menu);
  });
});

describe("statsRepository.ratingsPerDay", () => {
  it("counts ratings per day and hall, by the day the meal was served", async () => {
    await rateMeal("2026-11-10", "Thorne", "Lunch", [4, 5]);
    await rateMeal("2026-11-10", "Thorne", "Dinner", [3]);
    await rateMeal("2026-11-10", "Moulton", "Lunch", [2, 2, 2]);
    await rateMeal("2026-11-12", "Moulton", "Breakfast", [5]);
    const rows = await stats.ratingsPerDay(FROM, TO);
    expect(rows).toHaveLength(3);
    expect(rows).toEqual(
      expect.arrayContaining([
        { date: "2026-11-10", hall: "Thorne", count: 3 },
        { date: "2026-11-10", hall: "Moulton", count: 3 },
        { date: "2026-11-12", hall: "Moulton", count: 1 },
      ]),
    );
  });

  it("includes the first and last day and ignores days outside the range", async () => {
    await rateMeal("2026-11-08", "Thorne", "Dinner", [1]); // last week's Sunday
    await rateMeal(FROM, "Thorne", "Breakfast", [2]);
    await rateMeal(TO, "Moulton", "Dinner", [4, 4]);
    await rateMeal("2026-11-16", "Thorne", "Lunch", [5]); // next week's Monday
    expect(await stats.ratingsPerDay(FROM, TO)).toEqual(
      expect.arrayContaining([
        { date: FROM, hall: "Thorne", count: 1 },
        { date: TO, hall: "Moulton", count: 2 },
      ]),
    );
    expect(await stats.ratingsPerDay(FROM, TO)).toHaveLength(2);
  });

  it("leaves out meals nobody rated and ratings that were deleted", async () => {
    await insertMeal(db, "2026-11-11", "Thorne", "Lunch");
    const mealId = await rateMeal("2026-11-12", "Moulton", "Lunch", [3]);
    await ratings.deleteRating(userIds[0], mealId);
    expect(await stats.ratingsPerDay(FROM, TO)).toEqual([]);
  });
});

describe("statsRepository.dayAverages", () => {
  it("returns the average and vote count of every meal stored for that day", async () => {
    await rateMeal("2026-11-12", "Thorne", "Lunch", [4, 5]);
    await rateMeal("2026-11-12", "Moulton", "Dinner", [3]);
    const rows = await stats.dayAverages("2026-11-12");
    expect(rows).toHaveLength(2);
    expect(rows).toEqual(
      expect.arrayContaining([
        { hall: "Thorne", mealType: "Lunch", average: 4.5, count: 2 },
        { hall: "Moulton", mealType: "Dinner", average: 3, count: 1 },
      ]),
    );
  });

  it("a stored meal nobody rated has average null and count 0", async () => {
    await insertMeal(db, "2026-11-12", "Thorne", "Breakfast");
    expect(await stats.dayAverages("2026-11-12")).toEqual([{ hall: "Thorne", mealType: "Breakfast", average: null, count: 0 }]);
  });

  it("ignores other days", async () => {
    await rateMeal("2026-11-11", "Thorne", "Lunch", [4]);
    expect(await stats.dayAverages("2026-11-12")).toEqual([]);
  });
});
