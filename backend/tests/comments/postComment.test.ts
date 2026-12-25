import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sql } from "drizzle-orm";
import { createPostComment } from "../../src/comments/postComment";
import { createUserRepository } from "../../src/users/userRepository";
import { createTestDb } from "../helpers/testDb";
import { resetDb } from "../helpers/resetDb";

// Posting must be ONE trip to the database (each trip to Supabase costs ~90 ms).
// What gets saved is covered by the route tests (comments, replies, messages).
const { db, close } = createTestDb();
const meal = { serviceDate: "2026-11-12", hall: "Thorne", mealType: "Lunch" };
const postComment = createPostComment(db);
let ann: string;
let bob: string;

/** Adds a user without going through password hashing; returns their id. */
const addUser = async (username: string) =>
  (await createUserRepository(db).createUser({ username, email: `${username}@example.com`, password: "not-a-real-hash" })).id;
const count = async (table: "comments" | "meals" | "notifications") =>
  (await db.execute(sql.raw(`SELECT count(*)::int AS n FROM ${table}`)))[0].n;

beforeEach(async () => {
  await resetDb(db);
  [ann, bob] = [await addUser("ann"), await addUser("bob")];
});
afterEach(() => vi.restoreAllMocks());
afterAll(() => close());

describe("postComment: database trips", () => {
  it("a plain comment is one query and no separate transaction, even when the meal row doesn't exist yet", async () => {
    const execute = vi.spyOn(db, "execute");
    const transaction = vi.spyOn(db, "transaction");
    const created = await postComment({ ...meal, userId: ann, body: "Great soup", parentId: null });
    expect(created).toMatchObject({ body: "Great soup", username: "ann", parentId: null });
    expect(execute).toHaveBeenCalledTimes(1);
    expect(transaction).not.toHaveBeenCalled();
  });

  it("a reply that tags someone is also one query: messages never expire, so there is nothing to clean up", async () => {
    const top = await postComment({ ...meal, userId: ann, body: "Great soup", parentId: null });
    const execute = vi.spyOn(db, "execute");
    const reply = await postComment({ ...meal, userId: bob, body: "@ann agreed", parentId: top!.id });
    expect(reply?.parentId).toBe(top!.id);
    expect(execute).toHaveBeenCalledTimes(1);
    expect(await count("notifications")).toBe(1);
  });
});

describe("postComment: races", () => {
  it("many first comments at the same moment share one meal row and are all saved", async () => {
    const posts = Array.from({ length: 10 }, (_, i) => postComment({ ...meal, userId: i % 2 ? ann : bob, body: `c${i}`, parentId: null }));
    expect((await Promise.all(posts)).every((c) => c !== null)).toBe(true);
    expect(await count("meals")).toBe(1);
    expect(await count("comments")).toBe(10);
  });
});
