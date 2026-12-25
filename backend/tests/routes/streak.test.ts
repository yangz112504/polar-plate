import { afterAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { createApp } from "../../src/app";
import { createTestDb } from "../helpers/testDb";
import { resetDb } from "../helpers/resetDb";

// Step 8: GET /api/users/me/streak, the caller's current and longest rating streak.
const { db, close } = createTestDb();
const SECRET = "test-secret";
/** Builds an app whose clock is fixed at `now` (all apps share the one test DB). */
const appAt = (now: Date) => createApp({ db, secretKey: SECRET, now: () => now });

// 10:00 ET on consecutive weekdays (Tue-Fri), so Lunch is served each day.
const TUE = new Date("2026-11-10T15:00:00Z");
const WED = new Date("2026-11-11T15:00:00Z");
const THU = new Date("2026-11-12T15:00:00Z");
const FRI = new Date("2026-11-13T15:00:00Z");
// Thursday 11:30 pm ET is already Friday in UTC: the streak must follow New York's day.
const THU_LATE = new Date("2026-11-13T04:30:00Z");

let alice: string;
let bob: string;

/** Registers a user through the API and returns their JWT. */
async function register(username: string): Promise<string> {
  const res = await request(appAt(THU)).post("/api/users").send({ username, email: `${username}@example.com`, password: "pw-123456" });
  return res.body.token;
}
/** Rates Thorne Lunch on the day `now` falls on (POST /api/ratings only accepts today's meals). */
async function rateAt(now: Date, token: string, meal = "Lunch"): Promise<void> {
  const res = await request(appAt(now)).post("/api/ratings").set("Authorization", `Bearer ${token}`).send({ hall: "Thorne", meal, rating: 4 });
  expect(res.status).toBe(200);
}
const getStreak = (now: Date, token: string) =>
  request(appAt(now)).get("/api/users/me/streak").set("Authorization", `Bearer ${token}`);

beforeEach(async () => {
  await resetDb(db);
  alice = await register("alice");
  bob = await register("bob");
});
afterAll(() => close());

describe("GET /api/users/me/streak", () => {
  it("returns 401 without a token and 403 with a bad one", async () => {
    expect((await request(appAt(THU)).get("/api/users/me/streak")).status).toBe(401);
    expect((await request(appAt(THU)).get("/api/users/me/streak").set("Authorization", "Bearer bad")).status).toBe(403);
  });

  it("is all zero for a user who never rated", async () => {
    const res = await getStreak(THU, alice);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ current: 0, longest: 0, ratedToday: false });
  });

  it("counts consecutive rated days up to today", async () => {
    await rateAt(TUE, alice);
    await rateAt(WED, alice);
    await rateAt(THU, alice);
    expect((await getStreak(THU, alice)).body).toEqual({ current: 3, longest: 3, ratedToday: true });
  });

  it("keeps yesterday's streak alive the next day (grace), then breaks it a day later", async () => {
    await rateAt(TUE, alice);
    await rateAt(WED, alice);
    expect((await getStreak(THU, alice)).body).toEqual({ current: 2, longest: 2, ratedToday: false });
    expect((await getStreak(FRI, alice)).body).toEqual({ current: 0, longest: 2, ratedToday: false });
  });

  it("uses New York's day, not UTC's (late Thursday evening is still Thursday)", async () => {
    await rateAt(WED, alice);
    await rateAt(THU, alice);
    expect((await getStreak(THU_LATE, alice)).body).toEqual({ current: 2, longest: 2, ratedToday: true });
  });

  it("only counts the caller's ratings", async () => {
    await rateAt(TUE, bob);
    await rateAt(WED, bob);
    await rateAt(THU, bob);
    await rateAt(THU, alice);
    expect((await getStreak(THU, alice)).body).toEqual({ current: 1, longest: 1, ratedToday: true });
    expect((await getStreak(THU, bob)).body).toEqual({ current: 3, longest: 3, ratedToday: true });
  });

  it("drops today from the streak when today's only rating is deleted", async () => {
    await rateAt(WED, alice);
    await rateAt(THU, alice);
    const history = await request(appAt(THU)).get("/api/users/me/history").set("Authorization", `Bearer ${alice}`);
    const todays = history.body.entries.find((e: { serviceDate: string }) => e.serviceDate === "2026-11-12");
    const del = await request(appAt(THU)).delete(`/api/ratings/${todays.mealId}`).set("Authorization", `Bearer ${alice}`);
    expect(del.status).toBe(200);
    expect((await getStreak(THU, alice)).body).toEqual({ current: 1, longest: 1, ratedToday: false });
  });
});
