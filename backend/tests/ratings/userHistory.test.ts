import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { createTestDb } from "../helpers/testDb";
import { resetDb } from "../helpers/resetDb";
import { createUserRepository } from "../../src/users/userRepository";
import { createRatingRepository } from "../../src/ratings/ratingRepository";

// Step 6: a user's rating history (ratings JOIN meals, with favorite state). Favorites come first.
const { db, close } = createTestDb();
const users = createUserRepository(db);
const repo = createRatingRepository(db);

let aliceId: string;
let bobId: string;

beforeEach(async () => {
  await resetDb(db);
  aliceId = (await users.createUser({ username: "alice", email: "a@example.com", password: "h" })).id;
  bobId = (await users.createUser({ username: "bob", email: "b@example.com", password: "h" })).id;
});
afterAll(() => close());

/** Fixture: saves a rating through the repository and returns the meal id. */
async function rate(userId: string, date: string, hall: string, mealType: string, score: number) {
  return (await repo.rateMeal({ userId, serviceDate: date, hall, mealType, score })).mealId;
}
/** Fixture: marks a meal as a favorite in the given slot with plain SQL, so these tests do not depend on favoriteRepository. */
async function favorite(userId: string, mealId: string, slot: number) {
  await db.execute(sql`INSERT INTO favorites (user_id, meal_id, slot) VALUES (${userId}::uuid, ${mealId}::uuid, ${slot})`);
}

describe("ratingRepository.listUserHistory", () => {
  it("returns no entries and total 0 for a user who has rated nothing", async () => {
    expect(await repo.listUserHistory(aliceId, { sort: "newest", limit: 30, offset: 0 })).toEqual({ entries: [], total: 0 });
  });

  it("returns what a history row needs: meal identity, score as a number, rating time, favorite flags", async () => {
    const mealId = await rate(aliceId, "2026-11-12", "Thorne", "Lunch", 3.5);
    const { entries, total } = await repo.listUserHistory(aliceId, { sort: "newest", limit: 30, offset: 0 });
    expect(total).toBe(1);
    expect(entries[0]).toMatchObject({
      mealId,
      serviceDate: "2026-11-12",
      hall: "Thorne",
      mealType: "Lunch",
      items: null, // no menu stored for this meal
      score: 3.5,
      isFavorite: false,
    });
    expect(entries[0].ratedAt).toBeInstanceOf(Date);
  });

  it("only returns the asking user's ratings", async () => {
    await rate(aliceId, "2026-11-12", "Thorne", "Lunch", 4);
    await rate(bobId, "2026-11-12", "Moulton", "Dinner", 2);
    const { entries, total } = await repo.listUserHistory(aliceId, { sort: "newest", limit: 30, offset: 0 });
    expect(total).toBe(1);
    expect(entries.map((e) => e.hall)).toEqual(["Thorne"]);
  });

  it("sorts newest first by meal day, then by when it was rated", async () => {
    await rate(aliceId, "2026-11-10", "Thorne", "Lunch", 3);
    await rate(aliceId, "2026-11-12", "Thorne", "Lunch", 3);
    await rate(aliceId, "2026-11-12", "Moulton", "Lunch", 3); // rated after the Thorne one, same day
    const { entries } = await repo.listUserHistory(aliceId, { sort: "newest", limit: 30, offset: 0 });
    expect(entries.map((e) => `${e.serviceDate} ${e.hall}`)).toEqual([
      "2026-11-12 Moulton",
      "2026-11-12 Thorne",
      "2026-11-10 Thorne",
    ]);
  });

  it("sorts oldest first by meal day, then by when it was rated", async () => {
    await rate(aliceId, "2026-11-12", "Thorne", "Lunch", 3);
    await rate(aliceId, "2026-11-10", "Thorne", "Lunch", 3);
    await rate(aliceId, "2026-11-10", "Moulton", "Lunch", 3); // rated after the Thorne one, same day
    const { entries } = await repo.listUserHistory(aliceId, { sort: "oldest", limit: 30, offset: 0 });
    expect(entries.map((e) => `${e.serviceDate} ${e.hall}`)).toEqual([
      "2026-11-10 Thorne",
      "2026-11-10 Moulton",
      "2026-11-12 Thorne",
    ]);
  });

  it("oldest still lists favorites first", async () => {
    await rate(aliceId, "2026-11-10", "Thorne", "Lunch", 3);
    const fav = await rate(aliceId, "2026-11-12", "Thorne", "Lunch", 3);
    await favorite(aliceId, fav, 1);
    const { entries } = await repo.listUserHistory(aliceId, { sort: "oldest", limit: 30, offset: 0 });
    expect(entries.map((e) => e.mealId)[0]).toBe(fav);
  });

  it("sorts highest first and lowest first (ties: newer meal first)", async () => {
    await rate(aliceId, "2026-11-10", "Thorne", "Lunch", 5);
    await rate(aliceId, "2026-11-11", "Thorne", "Lunch", 1.5);
    await rate(aliceId, "2026-11-12", "Thorne", "Lunch", 5);
    const high = await repo.listUserHistory(aliceId, { sort: "highest", limit: 30, offset: 0 });
    expect(high.entries.map((e) => [e.serviceDate, e.score])).toEqual([
      ["2026-11-12", 5],
      ["2026-11-10", 5],
      ["2026-11-11", 1.5],
    ]);
    const low = await repo.listUserHistory(aliceId, { sort: "lowest", limit: 30, offset: 0 });
    expect(low.entries[0].score).toBe(1.5);
  });

  it("pages with limit and offset, and total is always the full count", async () => {
    for (const d of ["2026-11-08", "2026-11-09", "2026-11-10", "2026-11-11", "2026-11-12"]) {
      await rate(aliceId, d, "Thorne", "Lunch", 3);
    }
    const page1 = await repo.listUserHistory(aliceId, { sort: "newest", limit: 2, offset: 0 });
    const page2 = await repo.listUserHistory(aliceId, { sort: "newest", limit: 2, offset: 2 });
    const page3 = await repo.listUserHistory(aliceId, { sort: "newest", limit: 2, offset: 4 });
    expect(page1.entries.map((e) => e.serviceDate)).toEqual(["2026-11-12", "2026-11-11"]);
    expect(page2.entries.map((e) => e.serviceDate)).toEqual(["2026-11-10", "2026-11-09"]);
    expect(page3.entries.map((e) => e.serviceDate)).toEqual(["2026-11-08"]);
    expect([page1.total, page2.total, page3.total]).toEqual([5, 5, 5]);
  });

  it("an offset past the end returns no entries but still the true total", async () => {
    await rate(aliceId, "2026-11-12", "Thorne", "Lunch", 3);
    expect(await repo.listUserHistory(aliceId, { sort: "newest", limit: 30, offset: 50 })).toEqual({ entries: [], total: 1 });
  });

  it("flags favorites per user", async () => {
    const m1 = await rate(aliceId, "2026-11-10", "Thorne", "Lunch", 4);
    const m2 = await rate(aliceId, "2026-11-11", "Thorne", "Lunch", 4);
    await rate(bobId, "2026-11-10", "Thorne", "Lunch", 4);
    const m3 = await rate(bobId, "2026-11-12", "Thorne", "Lunch", 4);
    await favorite(aliceId, m1, 1);
    await favorite(bobId, m3, 1); // bob's favorite must not show up as alice's
    const { entries } = await repo.listUserHistory(aliceId, { sort: "newest", limit: 30, offset: 0 });
    expect(Object.fromEntries(entries.map((e) => [e.mealId, e.isFavorite]))).toEqual({ [m1]: true, [m2]: false });
  });

  it("lists favorites first, in slot order, whatever the sort; the rest follow in the chosen order", async () => {
    const a = await rate(aliceId, "2026-11-10", "Thorne", "Lunch", 5);
    const b = await rate(aliceId, "2026-11-11", "Thorne", "Lunch", 1);
    const c = await rate(aliceId, "2026-11-12", "Thorne", "Lunch", 3);
    const d = await rate(aliceId, "2026-11-13", "Thorne", "Lunch", 4);
    await favorite(aliceId, a, 2);
    await favorite(aliceId, b, 1);
    for (const sort of ["newest", "highest", "lowest"] as const) {
      const { entries } = await repo.listUserHistory(aliceId, { sort, limit: 30, offset: 0 });
      expect(entries.slice(0, 2).map((e) => e.mealId)).toEqual([b, a]);
    }
    const newest = await repo.listUserHistory(aliceId, { sort: "newest", limit: 30, offset: 0 });
    expect(newest.entries.slice(2).map((e) => e.mealId)).toEqual([d, c]);
    // Page 2 never repeats a favorite: favorites live on page 1 only.
    const page2 = await repo.listUserHistory(aliceId, { sort: "newest", limit: 2, offset: 2 });
    expect(page2.entries.map((e) => e.mealId)).toEqual([d, c]);
  });

  it("returns the stored menu items when the meal has them", async () => {
    const mealId = await rate(aliceId, "2026-11-12", "Thorne", "Lunch", 4);
    const items = [{ category: "Grill", items: ["Burger", "Fries"] }];
    await db.execute(sql`UPDATE meals SET items = ${JSON.stringify(items)}::jsonb WHERE id = ${mealId}::uuid`);
    const { entries } = await repo.listUserHistory(aliceId, { sort: "newest", limit: 30, offset: 0 });
    expect(entries[0].items).toEqual(items);
  });
});
