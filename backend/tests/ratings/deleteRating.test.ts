import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { createTestDb } from "../helpers/testDb";
import { resetDb } from "../helpers/resetDb";
import { createUserRepository } from "../../src/users/userRepository";
import { createRatingRepository } from "../../src/ratings/ratingRepository";
import { createFavoriteRepository } from "../../src/favorites/favoriteRepository";

// Step 6: a user can delete their own rating (from the history menu). It also un-favorites the meal.
const { db, close } = createTestDb();
const users = createUserRepository(db);
const repo = createRatingRepository(db);
const favorites = createFavoriteRepository(db);

let aliceId: string;
let bobId: string;
let mealId: string;

beforeEach(async () => {
  await resetDb(db);
  aliceId = (await users.createUser({ username: "alice", email: "a@example.com", password: "h" })).id;
  bobId = (await users.createUser({ username: "bob", email: "b@example.com", password: "h" })).id;
  mealId = (await repo.rateMeal({ userId: aliceId, serviceDate: "2026-11-10", hall: "Thorne", mealType: "Lunch", score: 4 })).mealId;
  await repo.rateMeal({ userId: bobId, serviceDate: "2026-11-10", hall: "Thorne", mealType: "Lunch", score: 2 });
});
afterAll(() => close());

describe("ratingRepository.deleteRating", () => {
  it("deletes the user's rating and returns true; the meal's average and count update", async () => {
    expect(await repo.deleteRating(aliceId, mealId)).toBe(true);
    expect(await repo.findUserRating(aliceId, mealId)).toBeNull();
    expect(await repo.getMealStats(mealId)).toEqual({ average: 2, count: 1 });
  });

  it("never deletes another user's rating", async () => {
    await repo.deleteRating(aliceId, mealId);
    expect(await repo.findUserRating(bobId, mealId)).toBe(2);
  });

  it("returns false when the user has no rating for that meal (or the meal does not exist)", async () => {
    await repo.deleteRating(aliceId, mealId);
    expect(await repo.deleteRating(aliceId, mealId)).toBe(false);
    expect(await repo.deleteRating(aliceId, "00000000-0000-0000-0000-000000000000")).toBe(false);
  });

  it("also removes the user's favorite for that meal, and only theirs", async () => {
    await favorites.add(aliceId, mealId);
    await favorites.add(bobId, mealId);
    await repo.deleteRating(aliceId, mealId);
    const rows = await db.execute<{ user_id: string }>(sql`SELECT user_id FROM favorites`);
    expect(rows.map((r) => r.user_id)).toEqual([bobId]);
  });

  it("the meal can be rated again afterwards", async () => {
    await repo.deleteRating(aliceId, mealId);
    const again = await repo.rateMeal({ userId: aliceId, serviceDate: "2026-11-10", hall: "Thorne", mealType: "Lunch", score: 5 });
    expect(again.created).toBe(true);
  });
});
