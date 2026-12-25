import { afterAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import * as schema from "../../src/db/schema";
import { createApp } from "../../src/app";
import { createRatingRepository } from "../../src/ratings/ratingRepository";
import { createTestDb, TEST_DATABASE_URL } from "../helpers/testDb";
import { resetDb } from "../helpers/resetDb";

// Step 6: history, favorites (pin = favorite, max 3) and delete-my-rating routes.
const SECRET = "test-secret";
const { db, close } = createTestDb();
const app = createApp({ db, secretKey: SECRET });
const ratings = createRatingRepository(db);
const alice = { username: "alice", email: "alice@example.com", password: "pw-alice-123" };
const bob = { username: "bob", email: "bob@example.com", password: "pw-bob-12345" };
const NO_SUCH_MEAL = "00000000-0000-0000-0000-000000000000";

let aliceToken: string;
let bobToken: string;
let aliceId: string;

beforeEach(async () => {
  await resetDb(db);
  aliceToken = (await request(app).post("/api/users").send(alice)).body.token;
  bobToken = (await request(app).post("/api/users").send(bob)).body.token;
  aliceId = (await request(app).get("/api/users/me").set("Authorization", `Bearer ${aliceToken}`)).body.user.id;
});
afterAll(() => close());

const auth = (token: string) => ({ Authorization: `Bearer ${token}` });
const history = (token: string, query = "") => request(app).get(`/api/users/me/history${query}`).set(auth(token));
const fav = (token: string, mealId: string) => request(app).put(`/api/favorites/${mealId}`).set(auth(token));
const unfav = (token: string, mealId: string) => request(app).delete(`/api/favorites/${mealId}`).set(auth(token));
const deleteRating = (token: string, mealId: string) => request(app).delete(`/api/ratings/${mealId}`).set(auth(token));
/** Fixture: alice rates a meal on a given day (the rating route only allows today, so use the repository). */
const aliceRates = async (date: string, mealType: string, score: number) =>
  (await ratings.rateMeal({ userId: aliceId, serviceDate: date, hall: "Thorne", mealType, score })).mealId;

describe("GET /api/users/me/history", () => {
  it("returns 401 without a token", async () => {
    expect((await request(app).get("/api/users/me/history")).status).toBe(401);
  });

  it("returns an empty list for a new user", async () => {
    const res = await history(aliceToken);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ entries: [], total: 0 });
  });

  it("returns the caller's entries in the API shape, newest first, with JSON-safe values", async () => {
    const older = await aliceRates("2026-11-10", "Lunch", 3);
    const newer = await aliceRates("2026-11-12", "Dinner", 4.5);
    const res = await history(aliceToken);
    expect(res.body.total).toBe(2);
    expect(res.body.entries.map((e: { mealId: string }) => e.mealId)).toEqual([newer, older]);
    expect(res.body.entries[0]).toEqual({
      mealId: newer,
      serviceDate: "2026-11-12",
      hall: "Thorne",
      mealType: "Dinner",
      items: null,
      score: 4.5,
      ratedAt: expect.any(String),
      isFavorite: false,
      note: null, // Step 14: only this route sends it
      ratingId: expect.any(String), // Step 14, slice 2: to open the rating's comments
      commentCount: 0,
    });
  });

  it("never shows another user's ratings", async () => {
    await aliceRates("2026-11-12", "Lunch", 4);
    const res = await history(bobToken);
    expect(res.body).toEqual({ entries: [], total: 0 });
  });

  it("supports sort=oldest", async () => {
    await aliceRates("2026-11-10", "Lunch", 3);
    await aliceRates("2026-11-12", "Lunch", 3);
    const res = await history(aliceToken, "?sort=oldest");
    expect(res.status).toBe(200);
    expect(res.body.entries.map((e: { serviceDate: string }) => e.serviceDate)).toEqual(["2026-11-10", "2026-11-12"]);
  });

  it("supports sort=highest and sort=lowest", async () => {
    await aliceRates("2026-11-10", "Lunch", 5);
    await aliceRates("2026-11-11", "Lunch", 1);
    expect((await history(aliceToken, "?sort=highest")).body.entries[0].score).toBe(5);
    expect((await history(aliceToken, "?sort=lowest")).body.entries[0].score).toBe(1);
  });

  it("supports limit and offset", async () => {
    for (const d of ["2026-11-10", "2026-11-11", "2026-11-12"]) await aliceRates(d, "Lunch", 3);
    const res = await history(aliceToken, "?limit=1&offset=1");
    expect(res.body.entries.map((e: { serviceDate: string }) => e.serviceDate)).toEqual(["2026-11-11"]);
    expect(res.body.total).toBe(3);
  });

  it.each(["?sort=bogus", "?limit=0", "?limit=101", "?limit=abc", "?offset=-1", "?offset=1.5"])(
    "returns 400 for bad query %s",
    async (q) => {
      expect((await history(aliceToken, q)).status).toBe(400);
    },
  );

  // Latency: every statement is a network round trip. auth lookup + the list + the count.
  it("uses at most 3 SQL statements (auth check, list, count)", async () => {
    await aliceRates("2026-11-12", "Lunch", 4);
    const statements: string[] = [];
    const client = postgres(TEST_DATABASE_URL);
    const countingDb = drizzle(client, { schema, logger: { logQuery: (q) => void statements.push(q) } });
    try {
      const res = await request(createApp({ db: countingDb, secretKey: SECRET }))
        .get("/api/users/me/history")
        .set(auth(aliceToken));
      expect(res.status).toBe(200);
      expect(statements.length).toBeLessThanOrEqual(3);
    } finally {
      await client.end();
    }
  });
});

describe("favorites routes", () => {
  it.each([
    ["PUT", () => request(app).put(`/api/favorites/${NO_SUCH_MEAL}`)],
    ["DELETE", () => request(app).delete(`/api/favorites/${NO_SUCH_MEAL}`)],
    ["DELETE rating", () => request(app).delete(`/api/ratings/${NO_SUCH_MEAL}`)],
  ])("%s returns 401 without a token", async (_m, send) => {
    expect((await send()).status).toBe(401);
  });

  it("PUT favorites a rated meal; history then shows it", async () => {
    const mealId = await aliceRates("2026-11-12", "Lunch", 4);
    const res = await fav(aliceToken, mealId);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ mealId, isFavorite: true });
    expect((await history(aliceToken)).body.entries[0]).toMatchObject({ isFavorite: true });
  });

  it("PUT twice is fine (idempotent)", async () => {
    const mealId = await aliceRates("2026-11-12", "Lunch", 4);
    await fav(aliceToken, mealId);
    expect((await fav(aliceToken, mealId)).status).toBe(200);
  });

  it("PUT returns 404 for a meal the caller has not rated (even if someone else has)", async () => {
    const mealId = await aliceRates("2026-11-12", "Lunch", 4);
    const res = await fav(bobToken, mealId);
    expect(res.status).toBe(404);
    expect(res.body.message).toBe("You have not rated this meal");
    expect((await fav(aliceToken, NO_SUCH_MEAL)).status).toBe(404);
  });

  it("PUT allows 3 favorites and returns 409 for a 4th; removing one frees a slot", async () => {
    const ids: string[] = [];
    for (const d of ["2026-11-10", "2026-11-11", "2026-11-12", "2026-11-13"]) ids.push(await aliceRates(d, "Lunch", 4));
    for (const id of ids.slice(0, 3)) expect((await fav(aliceToken, id)).status).toBe(200);
    const full = await fav(aliceToken, ids[3]);
    expect(full.status).toBe(409);
    expect(full.body.message).toBe("You can have up to 3 favorites; remove one first");
    await unfav(aliceToken, ids[0]);
    expect((await fav(aliceToken, ids[3])).status).toBe(200);
  });

  it.each(["not-a-uuid", "123", "00000000-0000-0000-0000-00000000000z"])("returns 400 for meal id %s", async (id) => {
    expect((await fav(aliceToken, id)).status).toBe(400);
    expect((await unfav(aliceToken, id)).status).toBe(400);
    expect((await deleteRating(aliceToken, id)).status).toBe(400);
  });

  it("DELETE unfavorites; it is fine when it was not a favorite", async () => {
    const mealId = await aliceRates("2026-11-12", "Lunch", 4);
    await fav(aliceToken, mealId);
    const res = await unfav(aliceToken, mealId);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ mealId, isFavorite: false });
    expect((await history(aliceToken)).body.entries[0].isFavorite).toBe(false);
    expect((await unfav(aliceToken, mealId)).status).toBe(200);
  });

  it("DELETE by another user does not remove the owner's favorite", async () => {
    const mealId = await aliceRates("2026-11-12", "Lunch", 4);
    await fav(aliceToken, mealId);
    await unfav(bobToken, mealId);
    expect((await history(aliceToken)).body.entries[0].isFavorite).toBe(true);
  });
});

describe("DELETE /api/ratings/:mealId (delete my rating)", () => {
  it("deletes the caller's rating and its favorite; history no longer lists it", async () => {
    const mealId = await aliceRates("2026-11-12", "Lunch", 4);
    await fav(aliceToken, mealId);
    const res = await deleteRating(aliceToken, mealId);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ mealId, deleted: true });
    expect((await history(aliceToken)).body).toEqual({ entries: [], total: 0 });
  });

  it("returns 404 when the caller has no rating for that meal, and never touches someone else's", async () => {
    const mealId = await aliceRates("2026-11-12", "Lunch", 4);
    const res = await deleteRating(bobToken, mealId);
    expect(res.status).toBe(404);
    expect(res.body.message).toBe("You have not rated this meal");
    expect((await history(aliceToken)).body.total).toBe(1);
  });
});
