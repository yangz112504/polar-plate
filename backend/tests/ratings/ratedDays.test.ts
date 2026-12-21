import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { createTestDb } from "../helpers/testDb";
import { resetDb } from "../helpers/resetDb";
import { createUserRepository } from "../../src/users/userRepository";
import { createRatingRepository } from "../../src/ratings/ratingRepository";
import { insertMeal } from "../helpers/insertMeal";

// Step 8: ratingRepository.listRatedDays, the days (meal service dates) a user has rated, for streaks.
const { db, close } = createTestDb();
const users = createUserRepository(db);
const repo = createRatingRepository(db);

let alice: string;
let bob: string;

beforeEach(async () => {
  await resetDb(db);
  alice = (await users.createUser({ username: "alice", email: "a@example.com", password: "h" })).id;
  bob = (await users.createUser({ username: "bob", email: "b@example.com", password: "h" })).id;
});
afterAll(() => close());

/** Fixture: `userId` rates the given meal (created on first use by rateMeal). */
const rate = (userId: string, serviceDate: string, hall: string, mealType: string) =>
  repo.rateMeal({ userId, serviceDate, hall, mealType, score: 4 });

describe("ratingRepository.listRatedDays", () => {
  it("returns an empty list for a user with no ratings", async () => {
    expect(await repo.listRatedDays(alice)).toEqual([]);
  });

  it("returns each rated day once, as YYYY-MM-DD strings, even with several ratings that day", async () => {
    await rate(alice, "2026-11-11", "Thorne", "Lunch");
    await rate(alice, "2026-11-12", "Thorne", "Lunch");
    await rate(alice, "2026-11-12", "Moulton", "Dinner");
    const days = await repo.listRatedDays(alice);
    expect([...days].sort()).toEqual(["2026-11-11", "2026-11-12"]);
  });

  it("only returns the given user's days", async () => {
    await rate(alice, "2026-11-12", "Thorne", "Lunch");
    await rate(bob, "2026-11-10", "Thorne", "Lunch");
    expect(await repo.listRatedDays(alice)).toEqual(["2026-11-12"]);
    expect(await repo.listRatedDays(bob)).toEqual(["2026-11-10"]);
  });

  it("drops a day once its only rating is deleted", async () => {
    await rate(alice, "2026-11-11", "Thorne", "Lunch");
    await rate(alice, "2026-11-12", "Thorne", "Lunch");
    const mealId = await insertMeal(db, "2026-11-10", "Moulton", "Lunch");
    await rate(alice, "2026-11-10", "Moulton", "Lunch");
    expect(await repo.deleteRating(alice, mealId)).toBe(true);
    expect([...(await repo.listRatedDays(alice))].sort()).toEqual(["2026-11-11", "2026-11-12"]);
  });
});
