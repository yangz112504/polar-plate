import { afterAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { createApp } from "../../src/app";
import { createTestDb } from "../helpers/testDb";
import { insertMeal } from "../helpers/insertMeal";
import { resetDb } from "../helpers/resetDb";

// Step 20: GET /api/stats/export?week=<Monday>, one week of meal data as a spreadsheet file (CSV).
const { db, close } = createTestDb();
/** Builds an app whose clock is fixed at `now`: ratings and comments always go to that day's meals. */
const appAt = (now: Date) => createApp({ db, secretKey: "test-secret", now: () => now });

// Today is Thursday 2026-11-12, so this week starts Mon 2026-11-09 and last week Mon 2026-11-02.
const app = appAt(new Date("2026-11-12T15:00:00Z"));
const tuesday = appAt(new Date("2026-11-10T15:00:00Z"));
const lastTuesday = appAt(new Date("2026-11-03T15:00:00Z"));
const WEEK = "2026-11-09";
const HEADER = "\uFEFFDate,Day,Hall,Meal,Main dishes,Full menu,Average,Ratings,Average last week,Comments\r\n";

let alice: string;
let bob: string;

/** Registers a user through the API and returns their JWT. */
async function register(username: string): Promise<string> {
  const res = await request(app).post("/api/users").send({ username, email: `${username}@example.com`, password: "pw-123456" });
  return res.body.token;
}
const exportWeek = (week = WEEK, token = alice) =>
  request(app).get("/api/stats/export").query({ week }).set("Authorization", `Bearer ${token}`);
/** Rates Thorne Lunch on the day of `a`'s clock. */
async function rate(a: typeof app, token: string, rating: number, extra: object = {}): Promise<void> {
  const res = await request(a).post("/api/ratings").set("Authorization", `Bearer ${token}`).send({ hall: "Thorne", meal: "Lunch", rating, ...extra });
  expect(res.status).toBe(200);
}
/** Comments on Thorne Lunch on the day of `a`'s clock, and returns the comment's id. */
async function comment(a: typeof app, token: string, body: string, parentId?: string): Promise<string> {
  const res = await request(a).post("/api/comments").set("Authorization", `Bearer ${token}`).send({ hall: "Thorne", meal: "Lunch", body, parentId });
  expect(res.status).toBe(201);
  return res.body.id;
}

beforeEach(async () => {
  await resetDb(db);
  alice = await register("alice");
  bob = await register("bob");
});
afterAll(() => close());

describe("GET /api/stats/export", () => {
  it("returns 401 without a token and 403 with a bad one", async () => {
    expect((await request(app).get("/api/stats/export").query({ week: WEEK })).status).toBe(401);
    expect((await exportWeek(WEEK, "bad")).status).toBe(403);
  });

  it.each([
    ["missing", ""],
    ["not a date", "hello"],
    ["a day that doesn't exist", "2026-02-30"],
    ["not a Monday", "2026-11-10"],
    ["a week that hasn't started", "2026-11-16"],
  ])("refuses a week that is %s with a 400", async (_label, week) => {
    expect((await exportWeek(week)).status).toBe(400);
  });

  it("sends a CSV file named after the week; an empty week has only the header", async () => {
    const res = await exportWeek();
    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toMatch(/^text\/csv/);
    expect(res.headers["content-disposition"]).toBe('attachment; filename="polar-plate-meals-2026-11-09.csv"');
    expect(res.text).toBe(HEADER);
  });

  it("has the meal's menu, average, ratings and the same meal's average last week", async () => {
    await insertMeal(db, "2026-11-10", "Thorne", "Lunch", [{ category: "Main Course", items: ["Tacos"] }, { category: "Soup", items: ["Chili"] }]);
    await rate(tuesday, alice, 4);
    await rate(tuesday, bob, 5);
    await rate(lastTuesday, alice, 2);
    expect((await exportWeek()).text).toBe(`${HEADER}2026-11-10,Tuesday,Thorne,Lunch,Tacos,"Main Course: Tacos\nSoup: Chili",4.50,2,2.00,\r\n`);
  });

  it("lists Monday to Sunday only, by day, Thorne first, meals in serving order, unrated ones too", async () => {
    for (const [date, hall, meal] of [
      ["2026-11-08", "Thorne", "Dinner"], // last week
      ["2026-11-15", "Thorne", "Dinner"],
      ["2026-11-15", "Thorne", "Brunch"],
      ["2026-11-09", "Moulton", "Breakfast"],
      ["2026-11-09", "Thorne", "Dinner"],
      ["2026-11-09", "Thorne", "Lunch"],
      ["2026-11-09", "Thorne", "Breakfast"],
      ["2026-11-16", "Thorne", "Lunch"], // next week
    ]) await insertMeal(db, date, hall, meal);
    const lines = (await exportWeek()).text.split("\r\n").slice(1, -1);
    expect(lines.map((line) => line.split(",").filter((_, i) => i !== 1).slice(0, 3).join(" "))).toEqual([
      "2026-11-09 Thorne Breakfast",
      "2026-11-09 Thorne Lunch",
      "2026-11-09 Thorne Dinner",
      "2026-11-09 Moulton Breakfast",
      "2026-11-15 Thorne Brunch",
      "2026-11-15 Thorne Dinner",
    ]);
  });

  it("includes comments by votes, best first, and votes or comments never change the ratings count", async () => {
    await rate(tuesday, alice, 4);
    await rate(tuesday, bob, 5);
    await comment(tuesday, alice, "Fine");
    const best = await comment(tuesday, bob, "Loved it");
    for (const token of [alice, bob]) {
      await request(app).put(`/api/comments/${best}/vote`).set("Authorization", `Bearer ${token}`).send({ value: 1 });
    }
    const { text } = await exportWeek();
    expect(text).toContain(',4.50,2,,"Loved it (2 up, 0 down)\nFine (0 up, 0 down)"');
  });

  it("keeps at most the 10 best comments of a meal", async () => {
    for (let i = 1; i <= 11; i++) {
      // A new app each time: its comment limit (5 a minute) starts fresh.
      await comment(appAt(new Date("2026-11-10T15:00:00Z")), alice, `note-${i}.`);
    }
    const { text } = await exportWeek();
    expect(text.match(/note-/g)).toHaveLength(10);
    expect(text).not.toContain("note-11."); // same votes: the older ones win
  });

  it("is anonymous: no usernames, tags, ids, replies, private notes or comments on ratings", async () => {
    await rate(tuesday, alice, 4, { note: "my private note" });
    const top = await comment(tuesday, alice, "@bob taste this");
    await comment(tuesday, bob, "a reply", top);
    const ratingId = (await db.execute<{ id: string }>("SELECT id FROM ratings"))[0].id;
    await db.execute(`INSERT INTO rating_comments (rating_id, author_id, body) SELECT id, user_id, 'friends only' FROM ratings`);
    const { text } = await exportWeek();
    expect(text).toContain("@student taste this");
    for (const secret of ["alice", "bob", "a reply", "my private note", "friends only", top, ratingId]) {
      expect(text).not.toContain(secret);
    }
  });
});
