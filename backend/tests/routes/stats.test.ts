import { afterAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { createApp } from "../../src/app";
import { createTestDb } from "../helpers/testDb";
import { resetDb } from "../helpers/resetDb";
import { insertMeal } from "../helpers/insertMeal";

// Step 7: GET /api/stats/dashboard, everyone's stats for the Stats view on the dashboard.
const { db, close } = createTestDb();
const SECRET = "test-secret";
/** Builds an app whose clock is fixed at `now` (all apps share the one test DB). */
const appAt = (now: Date) => createApp({ db, secretKey: SECRET, now: () => now });

// Thursday 2026-11-12, 10:00 ET. Its week runs Mon 2026-11-09 .. Sun 2026-11-15.
const THURSDAY = new Date("2026-11-12T15:00:00Z");
const TUESDAY = new Date("2026-11-10T15:00:00Z");
const LAST_SUNDAY = new Date("2026-11-08T15:00:00Z");
const SATURDAY = new Date("2026-11-14T15:00:00Z");
const app = appAt(THURSDAY);

/** This week's 7 days, Monday first, each with both halls at the given counts (Thorne first). */
const WEEK_DAYS = ["2026-11-09", "2026-11-10", "2026-11-11", "2026-11-12", "2026-11-13", "2026-11-14", "2026-11-15"];
const perDay = (counts: Record<string, [number, number]> = {}) =>
  WEEK_DAYS.map((date) => ({
    date,
    counts: [
      { hall: "Thorne", count: counts[date]?.[0] ?? 0 },
      { hall: "Moulton", count: counts[date]?.[1] ?? 0 },
    ],
  }));

let tokens: string[];

/** Registers a user through the API and returns their JWT. */
async function register(username: string): Promise<string> {
  const res = await request(app).post("/api/users").send({ username, email: `${username}@example.com`, password: "pw-123456" });
  return res.body.token;
}
/**
 * Rates a meal through the API on the day `now` falls on: user i gives scores[i].
 * POST /api/ratings only accepts today's meals, so the clock picks the day.
 */
async function rateAt(now: Date, hall: string, meal: string, scores: number[]): Promise<void> {
  const a = appAt(now);
  for (let i = 0; i < scores.length; i++) {
    const res = await request(a).post("/api/ratings").set("Authorization", `Bearer ${tokens[i]}`).send({ hall, meal, rating: scores[i] });
    expect(res.status).toBe(200);
  }
}
const getStats = (a = app, token = tokens[0]) => request(a).get("/api/stats/dashboard").set("Authorization", `Bearer ${token}`);

beforeEach(async () => {
  await resetDb(db);
  tokens = [];
  for (const name of ["alice", "bob", "carol", "dave"]) tokens.push(await register(name));
});
afterAll(() => close());

describe("GET /api/stats/dashboard", () => {
  it("returns 401 without a token and 403 with a bad one", async () => {
    expect((await request(app).get("/api/stats/dashboard")).status).toBe(401);
    expect((await request(app).get("/api/stats/dashboard").set("Authorization", "Bearer bad")).status).toBe(403);
  });

  it("with no ratings: today's meals all empty and every weekly stat null", async () => {
    const res = await getStats();
    expect(res.status).toBe(200);
    expect(res.body).toEqual({
      date: "2026-11-12",
      weekStart: "2026-11-09",
      meals: ["Breakfast", "Lunch", "Dinner"],
      today: [
        { hall: "Thorne", meal: "Breakfast", average: null, count: 0 },
        { hall: "Thorne", meal: "Lunch", average: null, count: 0 },
        { hall: "Thorne", meal: "Dinner", average: null, count: 0 },
        { hall: "Moulton", meal: "Breakfast", average: null, count: 0 },
        { hall: "Moulton", meal: "Lunch", average: null, count: 0 },
        { hall: "Moulton", meal: "Dinner", average: null, count: 0 },
      ],
      week: { mostRated: null, lowest: null, highest: null },
      perDay: perDay(),
    });
  });

  it("today: fills in each meal's average (2 decimals) and vote count", async () => {
    await rateAt(THURSDAY, "Thorne", "Lunch", [4, 5]);
    const { today } = (await getStats()).body;
    expect(today).toContainEqual({ hall: "Thorne", meal: "Lunch", average: "4.50", count: 2 });
    expect(today).toContainEqual({ hall: "Moulton", meal: "Lunch", average: null, count: 0 });
  });

  it("on a weekend today's meals are Brunch and Dinner", async () => {
    const res = await getStats(appAt(SATURDAY));
    expect(res.body.meals).toEqual(["Brunch", "Dinner"]);
    expect(res.body.today.map((t: { hall: string; meal: string }) => `${t.hall} ${t.meal}`)).toEqual([
      "Thorne Brunch",
      "Thorne Dinner",
      "Moulton Brunch",
      "Moulton Dinner",
    ]);
  });

  it("week: most rated, lowest and highest (3+ votes) over this Mon-Sun week, both halls", async () => {
    await rateAt(LAST_SUNDAY, "Thorne", "Dinner", [0.5, 0.5, 0.5, 0.5]); // last week: ignored
    await rateAt(TUESDAY, "Thorne", "Lunch", [2, 2, 3]);
    await rateAt(TUESDAY, "Moulton", "Dinner", [5, 5]); // only 2 votes: not "highest"
    await rateAt(THURSDAY, "Moulton", "Lunch", [4, 4, 5, 5]);
    const { week } = (await getStats()).body;
    expect(week).toEqual({
      mostRated: { hall: "Moulton", meal: "Lunch", date: "2026-11-12", average: "4.50", count: 4, items: null },
      lowest: { hall: "Thorne", meal: "Lunch", date: "2026-11-10", average: "2.33", count: 3, items: null },
      highest: { hall: "Moulton", meal: "Lunch", date: "2026-11-12", average: "4.50", count: 4, items: null },
    });
  });

  it("week: each pick includes the meal's saved menu", async () => {
    const menu = [
      { category: "Main Course", items: ["Chicken tikka masala", "Basmati rice"] },
      { category: "Desserts", items: ["Rice pudding"] },
    ];
    await insertMeal(db, "2026-11-12", "Moulton", "Lunch", menu);
    await rateAt(THURSDAY, "Moulton", "Lunch", [4, 4, 5]);
    const { week } = (await getStats()).body;
    expect(week.mostRated.items).toEqual(menu);
    expect(week.highest.items).toEqual(menu);
  });

  it("perDay: ratings per day for each hall, all 7 days Mon-Sun, days ahead at 0", async () => {
    await rateAt(LAST_SUNDAY, "Thorne", "Dinner", [3, 3]); // last week: ignored
    await rateAt(TUESDAY, "Thorne", "Lunch", [2, 2, 3]);
    await rateAt(TUESDAY, "Thorne", "Dinner", [4]);
    await rateAt(TUESDAY, "Moulton", "Dinner", [5, 5]);
    await rateAt(THURSDAY, "Moulton", "Lunch", [4]);
    const { perDay: days } = (await getStats()).body;
    expect(days).toEqual(perDay({ "2026-11-10": [4, 2], "2026-11-12": [0, 1] }));
  });

  it("never sends meal or user ids", async () => {
    await rateAt(THURSDAY, "Thorne", "Lunch", [4, 4, 4]);
    const res = await getStats();
    expect(res.status).toBe(200); // without this a 404 body would pass the check below
    const text = JSON.stringify(res.body);
    expect(text).not.toMatch(/mealId|userId|"id"/);
  });
});
