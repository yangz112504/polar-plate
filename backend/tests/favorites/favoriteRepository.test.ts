import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { createTestDb } from "../helpers/testDb";
import { resetDb } from "../helpers/resetDb";
import { createUserRepository } from "../../src/users/userRepository";
import { createRatingRepository } from "../../src/ratings/ratingRepository";
import { createFavoriteRepository } from "../../src/favorites/favoriteRepository";
import { insertMeal } from "../helpers/insertMeal";

// Step 6: a favorite is a rated meal the user pins to their profile. At most 3 per user (slots 1-3).
const { db, close } = createTestDb();
const users = createUserRepository(db);
const ratings = createRatingRepository(db);
const repo = createFavoriteRepository(db);

let aliceId: string;
let bobId: string;
let m1: string; // alice rated
let m2: string; // alice rated
let m3: string; // alice rated
let m4: string; // alice rated
let unrated: string; // nobody rated

beforeEach(async () => {
  await resetDb(db);
  aliceId = (await users.createUser({ username: "alice", email: "a@example.com", password: "h" })).id;
  bobId = (await users.createUser({ username: "bob", email: "b@example.com", password: "h" })).id;
  const rate = async (date: string, score: number) =>
    (await ratings.rateMeal({ userId: aliceId, serviceDate: date, hall: "Thorne", mealType: "Lunch", score })).mealId;
  m1 = await rate("2026-11-10", 4);
  m2 = await rate("2026-11-11", 5);
  m3 = await rate("2026-11-13", 3);
  m4 = await rate("2026-11-14", 2);
  unrated = await insertMeal(db, "2026-11-12", "Moulton", "Dinner");
});
afterAll(() => close());

/** Reads the favorites table directly: the user's [meal_id, slot] pairs ordered by slot. */
async function rowsFor(userId: string) {
  const rows = await db.execute<{ meal_id: string; slot: number }>(
    sql`SELECT meal_id, slot FROM favorites WHERE user_id = ${userId}::uuid ORDER BY slot`,
  );
  return rows.map((r) => [r.meal_id, r.slot] as const);
}

describe("favoriteRepository.add", () => {
  it("favorites a rated meal into the lowest free slot and returns ok", async () => {
    expect(await repo.add(aliceId, m1)).toBe("ok");
    expect(await repo.add(aliceId, m2)).toBe("ok");
    expect(await rowsFor(aliceId)).toEqual([[m1, 1], [m2, 2]]);
  });

  it("is idempotent: adding twice leaves one row in the same slot and still returns ok", async () => {
    await repo.add(aliceId, m1);
    expect(await repo.add(aliceId, m1)).toBe("ok");
    expect(await rowsFor(aliceId)).toEqual([[m1, 1]]);
  });

  it("returns not_rated and stores nothing for a meal the user has not rated", async () => {
    expect(await repo.add(aliceId, unrated)).toBe("not_rated");
    expect(await repo.add(bobId, m1)).toBe("not_rated"); // alice rated m1, bob did not
    expect(await repo.add(aliceId, "00000000-0000-0000-0000-000000000000")).toBe("not_rated");
    expect(await rowsFor(aliceId)).toEqual([]);
    expect(await rowsFor(bobId)).toEqual([]);
  });

  it("allows 3 favorites; a 4th returns full and changes nothing", async () => {
    for (const m of [m1, m2, m3]) expect(await repo.add(aliceId, m)).toBe("ok");
    expect(await repo.add(aliceId, m4)).toBe("full");
    expect((await rowsFor(aliceId)).map(([id]) => id)).toEqual([m1, m2, m3]);
  });

  it("adding an existing favorite when all 3 slots are used is still ok", async () => {
    for (const m of [m1, m2, m3]) await repo.add(aliceId, m);
    expect(await repo.add(aliceId, m2)).toBe("ok");
  });

  it("two users can each favorite the same meal", async () => {
    await ratings.rateMeal({ userId: bobId, serviceDate: "2026-11-10", hall: "Thorne", mealType: "Lunch", score: 2 });
    expect(await repo.add(aliceId, m1)).toBe("ok");
    expect(await repo.add(bobId, m1)).toBe("ok");
  });

  it("concurrent adds never exceed 3", async () => {
    await Promise.allSettled([m1, m2, m3, m4].map((m) => repo.add(aliceId, m)));
    expect((await rowsFor(aliceId)).length).toBeLessThanOrEqual(3);
  });

  // The database itself must enforce the limit, even if the repository code were wrong.
  it("the database rejects a duplicate slot, a slot outside 1-3, and a missing slot", async () => {
    await repo.add(aliceId, m1); // slot 1
    const insert = (meal: string, slot: number | null) =>
      db.execute(sql`INSERT INTO favorites (user_id, meal_id, slot) VALUES (${aliceId}::uuid, ${meal}::uuid, ${slot})`);
    await expect(insert(m2, 1)).rejects.toThrow();
    await expect(insert(m2, 0)).rejects.toThrow();
    await expect(insert(m2, 4)).rejects.toThrow();
    await expect(insert(m2, null)).rejects.toThrow();
  });
});

// From /code-review: a favorite without a rating is shown nowhere, so it can't be removed and its slot is lost.
describe("a favorite never outlives its rating", () => {
  it("pinning while the rating is being deleted returns not_rated and uses no slot", async () => {
    let adding: Promise<string> | undefined;
    await db.transaction(async (tx) => {
      await createRatingRepository(tx as unknown as typeof db).deleteRating(aliceId, m1);
      // Not committed yet, so this request (on another connection) still sees the rating.
      adding = repo.add(aliceId, m1);
      await new Promise((resolve) => setTimeout(resolve, 200));
    });
    expect(await adding).toBe("not_rated");
    expect(await rowsFor(aliceId)).toEqual([]);
  });

  it("the database refuses a favorite for a meal the user has not rated", async () => {
    await expect(
      db.execute(sql`INSERT INTO favorites (user_id, meal_id, slot) VALUES (${aliceId}::uuid, ${unrated}::uuid, 1)`),
    ).rejects.toThrow();
  });

  it("the database removes the favorite together with its rating", async () => {
    await repo.add(aliceId, m1);
    await repo.add(aliceId, m2);
    await db.execute(sql`DELETE FROM ratings WHERE user_id = ${aliceId}::uuid AND meal_id = ${m1}::uuid`);
    expect(await rowsFor(aliceId)).toEqual([[m2, 2]]);
  });
});

describe("favoriteRepository.remove", () => {
  it("removes the favorite and returns true", async () => {
    await repo.add(aliceId, m1);
    expect(await repo.remove(aliceId, m1)).toBe(true);
    expect(await rowsFor(aliceId)).toEqual([]);
  });

  it("returns false when it was not a favorite, and never touches another user's favorite", async () => {
    await repo.add(aliceId, m1);
    expect(await repo.remove(bobId, m1)).toBe(false);
    expect(await repo.remove(aliceId, m2)).toBe(false);
    expect(await rowsFor(aliceId)).toEqual([[m1, 1]]);
  });

  it("frees the slot for another meal", async () => {
    for (const m of [m1, m2, m3]) await repo.add(aliceId, m);
    await repo.remove(aliceId, m2);
    expect(await repo.add(aliceId, m4)).toBe("ok");
    expect(await rowsFor(aliceId)).toEqual([[m1, 1], [m4, 2], [m3, 3]]);
  });
});
