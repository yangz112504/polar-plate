import { afterAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { sql } from "drizzle-orm";
import { createApp } from "../../src/app";
import { createTestDb } from "../helpers/testDb";
import { insertMeal } from "../helpers/insertMeal";
import { resetDb } from "../helpers/resetDb";

const { db, close } = createTestDb();

// The server decides the day. Fixed clock: Thursday 2026-11-12, 10:00 ET (weekday: Breakfast/Lunch/Dinner).
const DATE = "2026-11-12";
const NOW = new Date("2026-11-12T15:00:00Z");
const SECRET = "test-secret";
/** Builds an app whose clock is fixed at `now`. Each app has its own rate-limit counters. */
const appAt = (now: Date) => createApp({ db, secretKey: SECRET, now: () => now });
const app = appAt(NOW);

const meal = { hall: "Thorne", meal: "Lunch" };
const LIST = "/api/comments/Thorne/Lunch";
let aliceToken: string;
let bobToken: string;

/** Registers a user through the API and returns their JWT. */
async function register(username: string): Promise<string> {
  const res = await request(app).post("/api/users").send({ username, email: `${username}@example.com`, password: "pw-123456" });
  return res.body.token;
}
/** Looks up a user's id straight from the DB (the API never needs to tell a user their own id). */
const userId = async (username: string): Promise<string> =>
  (await db.execute<{ id: string }>(sql`SELECT id FROM users WHERE username = ${username}`))[0].id;

const post = (token: string, body: object, a = app) =>
  request(a).post("/api/comments").set("Authorization", `Bearer ${token}`).send(body);
const list = (token: string, path = LIST) => request(app).get(path).set("Authorization", `Bearer ${token}`);
const del = (token: string, id: string) => request(app).delete(`/api/comments/${id}`).set("Authorization", `Bearer ${token}`);
const vote = (token: string, id: string, value: unknown) =>
  request(app).put(`/api/comments/${id}/vote`).set("Authorization", `Bearer ${token}`).send({ value });
const unvote = (token: string, id: string) =>
  request(app).delete(`/api/comments/${id}/vote`).set("Authorization", `Bearer ${token}`);
const count = async (table: "comments" | "comment_votes" | "meals") =>
  (await db.execute(sql.raw(`SELECT count(*)::int AS n FROM ${table}`)))[0].n;
/** Posts a comment as `token` and returns its id. */
const commentId = async (token: string, body = "Great soup"): Promise<string> => (await post(token, { ...meal, body })).body.id;

const MISSING_ID = "00000000-0000-4000-8000-000000000000";

beforeEach(async () => {
  await resetDb(db);
  aliceToken = await register("alice");
  bobToken = await register("bob");
});
afterAll(() => close());

describe("authentication on comment routes", () => {
  it.each([
    ["post", "/api/comments"],
    ["get", LIST],
    ["delete", `/api/comments/${MISSING_ID}`],
    ["put", `/api/comments/${MISSING_ID}/vote`],
    ["delete", `/api/comments/${MISSING_ID}/vote`],
  ] as const)("%s %s returns 401 without a token and 403 with a bad one", async (method, path) => {
    expect((await request(app)[method](path)).status).toBe(401);
    expect((await request(app)[method](path).set("Authorization", "Bearer bad")).status).toBe(403);
  });
});

describe("POST /api/comments", () => {
  // From /code-review: Postgres text can't hold this character, so it used to be a 500.
  it("refuses a null character with a clear 400", async () => {
    const res = await post(aliceToken, { ...meal, body: "hi\u0000there" });
    expect(res.status).toBe(400);
    expect(res.body.message).toBe("Comment contains an invalid character");
    expect(await count("comments")).toBe(0);
  });

  it("creates a comment on today's meal and returns it with 201", async () => {
    const res = await post(aliceToken, { ...meal, body: "Great soup" });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      body: "Great soup",
      author: { id: await userId("alice"), username: "alice" },
      upvotes: 0,
      downvotes: 0,
      myVote: 0,
      isMine: true,
    });
    expect(res.body.id).toEqual(expect.any(String));
    expect(new Date(res.body.createdAt).toString()).not.toBe("Invalid Date");
    expect(await count("comments")).toBe(1);
  });

  it("works before anyone has rated: it creates the meal row for the server's day", async () => {
    await post(aliceToken, { ...meal, body: "First!" });
    const rows = await db.execute(sql`SELECT service_date::text AS d, hall, meal_type FROM meals`);
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ d: DATE, hall: "Thorne", meal_type: "Lunch" });
  });

  it("reuses the existing meal row instead of creating a second one", async () => {
    await insertMeal(db, DATE, "Thorne", "Lunch");
    await post(aliceToken, { ...meal, body: "Hi" });
    expect(await count("meals")).toBe(1);
  });

  it("trims surrounding whitespace before saving", async () => {
    const res = await post(aliceToken, { ...meal, body: "   tasty  \n" });
    expect(res.body.body).toBe("tasty");
  });

  it("accepts exactly 500 characters", async () => {
    expect((await post(aliceToken, { ...meal, body: "a".repeat(500) })).status).toBe(201);
  });

  it.each([
    ["empty", ""],
    ["whitespace only", "   \n\t "],
    ["501 characters", "a".repeat(501)],
    ["not a string", 42],
    ["an operator object", { $ne: 1 }],
  ])("rejects a body that is %s with 400 and stores nothing", async (_label, body) => {
    const res = await post(aliceToken, { ...meal, body });
    expect(res.status).toBe(400);
    expect(res.body.message).toEqual(expect.any(String));
    expect(await count("comments")).toBe(0);
  });

  it.each([
    ["an unknown hall", { hall: "Nowhere", meal: "Lunch" }],
    ["an unknown meal", { hall: "Thorne", meal: "Snack" }],
    ["an operator object as hall", { hall: { $ne: 1 }, meal: "Lunch" }],
  ])("rejects %s with 400", async (_label, key) => {
    expect((await post(aliceToken, { ...key, body: "hi" })).status).toBe(400);
    expect(await count("meals")).toBe(0);
  });

  it("rejects a meal that is not served today (Lunch on a Saturday)", async () => {
    const saturday = appAt(new Date("2026-11-14T15:00:00Z"));
    const res = await post(aliceToken, { hall: "Thorne", meal: "Lunch", body: "hi" }, saturday);
    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/not served today/);
    expect(await count("comments")).toBe(0);
  });

  it("rate limits each user to 5 comments a minute (429 on the 6th)", async () => {
    for (let i = 0; i < 5; i++) expect((await post(aliceToken, { ...meal, body: `c${i}` })).status).toBe(201);
    const res = await post(aliceToken, { ...meal, body: "one too many" });
    expect(res.status).toBe(429);
    expect(res.body.message).toEqual(expect.any(String));
    expect(await count("comments")).toBe(5);
  });

  it("one user's rate limit does not block another user (counted per user, not per IP)", async () => {
    for (let i = 0; i < 6; i++) await post(aliceToken, { ...meal, body: `c${i}` });
    expect((await post(bobToken, { ...meal, body: "still allowed" })).status).toBe(201);
  });
});

describe("GET /api/comments/:hall/:meal", () => {
  it("returns an empty list when the meal has no row yet", async () => {
    const res = await list(aliceToken);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ comments: [] });
  });

  it("lists today's comments newest first, with author id and name, counts, myVote and isMine", async () => {
    await post(aliceToken, { ...meal, body: "first" });
    await post(bobToken, { ...meal, body: "second" });
    const res = await list(aliceToken);
    expect(res.status).toBe(200);
    expect(res.body.comments.map((c: { body: string }) => c.body)).toEqual(["second", "first"]);
    expect(res.body.comments[0]).toMatchObject({
      author: { id: await userId("bob"), username: "bob" },
      upvotes: 0,
      downvotes: 0,
      myVote: 0,
      isMine: false,
    });
    expect(res.body.comments[1]).toMatchObject({ author: { username: "alice" }, isMine: true });
  });

  it("only shows comments for that hall and meal on today's date", async () => {
    await post(aliceToken, { hall: "Moulton", meal: "Lunch", body: "other hall" });
    await post(aliceToken, { hall: "Thorne", meal: "Dinner", body: "other meal" });
    // Yesterday's Thorne Lunch, written straight to the DB (the API only accepts today).
    const yesterday = await insertMeal(db, "2026-11-11", "Thorne", "Lunch");
    await db.execute(sql`INSERT INTO comments (user_id, meal_id, body) VALUES (${await userId("alice")}::uuid, ${yesterday}::uuid, 'old')`);
    await post(aliceToken, { ...meal, body: "right one" });
    const res = await list(aliceToken);
    expect(res.body.comments.map((c: { body: string }) => c.body)).toEqual(["right one"]);
  });

  it("returns at most the 100 newest comments", async () => {
    const mealId = await insertMeal(db, DATE, "Thorne", "Lunch");
    const alice = await userId("alice");
    // Written straight to the DB to get past the rate limit; created_at spaced 1s apart so order is certain.
    await db.execute(sql`
      INSERT INTO comments (user_id, meal_id, body, created_at)
      SELECT ${alice}::uuid, ${mealId}::uuid, 'c' || n, now() - (n || ' seconds')::interval
      FROM generate_series(1, 101) AS n`);
    const res = await list(aliceToken);
    expect(res.body.comments).toHaveLength(100);
    expect(res.body.comments[0].body).toBe("c1"); // newest
    expect(res.body.comments.some((c: { body: string }) => c.body === "c101")).toBe(false); // oldest dropped
  });

  it("rejects an unknown hall or meal with 400", async () => {
    expect((await list(aliceToken, "/api/comments/Nowhere/Lunch")).status).toBe(400);
    expect((await list(aliceToken, "/api/comments/Thorne/Snack")).status).toBe(400);
  });
});

describe("DELETE /api/comments/:commentId", () => {
  it("lets the author delete their own comment", async () => {
    const id = await commentId(aliceToken);
    const res = await del(aliceToken, id);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ id, deleted: true });
    expect(await count("comments")).toBe(0);
  });

  it("returns 404 for someone else's comment and keeps it (same answer as a missing one)", async () => {
    const id = await commentId(aliceToken);
    const res = await del(bobToken, id);
    expect(res.status).toBe(404);
    expect(await count("comments")).toBe(1);
    expect((await del(bobToken, MISSING_ID)).body).toEqual(res.body);
  });

  it("removes the comment's votes too", async () => {
    const id = await commentId(aliceToken);
    await vote(bobToken, id, 1);
    await del(aliceToken, id);
    expect(await count("comment_votes")).toBe(0);
  });

  it("rejects an id that is not a UUID with 400", async () => {
    expect((await del(aliceToken, "not-a-uuid")).status).toBe(400);
  });
});

describe("votes: PUT and DELETE /api/comments/:commentId/vote", () => {
  it("an upvote counts as 1 up, 0 down, and shows as the caller's vote", async () => {
    const id = await commentId(aliceToken);
    const res = await vote(bobToken, id, 1);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ upvotes: 1, downvotes: 0, myVote: 1 });
    const [c] = (await list(bobToken)).body.comments;
    expect(c).toMatchObject({ upvotes: 1, downvotes: 0, myVote: 1 });
  });

  it("sending the same vote twice changes nothing (idempotent)", async () => {
    const id = await commentId(aliceToken);
    await vote(bobToken, id, 1);
    expect((await vote(bobToken, id, 1)).body).toEqual({ upvotes: 1, downvotes: 0, myVote: 1 });
    expect(await count("comment_votes")).toBe(1);
  });

  it("switching from up to down moves the vote (still one row)", async () => {
    const id = await commentId(aliceToken);
    await vote(bobToken, id, 1);
    expect((await vote(bobToken, id, -1)).body).toEqual({ upvotes: 0, downvotes: 1, myVote: -1 });
    expect(await count("comment_votes")).toBe(1);
  });

  it("DELETE removes the caller's vote, and is harmless when there is none", async () => {
    const id = await commentId(aliceToken);
    await vote(bobToken, id, -1);
    expect((await unvote(bobToken, id)).body).toEqual({ upvotes: 0, downvotes: 0, myVote: 0 });
    const again = await unvote(bobToken, id);
    expect(again.status).toBe(200);
    expect(again.body).toEqual({ upvotes: 0, downvotes: 0, myVote: 0 });
  });

  it("counts up and down votes separately across users, and myVote is per viewer", async () => {
    const id = await commentId(aliceToken);
    await vote(aliceToken, id, 1);
    await vote(bobToken, id, -1);
    expect((await list(aliceToken)).body.comments[0]).toMatchObject({ upvotes: 1, downvotes: 1, myVote: 1 });
    expect((await list(bobToken)).body.comments[0]).toMatchObject({ upvotes: 1, downvotes: 1, myVote: -1 });
  });

  it("lets users vote on their own comment", async () => {
    const id = await commentId(aliceToken);
    const res = await vote(aliceToken, id, 1);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ upvotes: 1, downvotes: 0, myVote: 1 });
  });

  it("returns 404 for a comment that does not exist", async () => {
    expect((await vote(bobToken, MISSING_ID, 1)).status).toBe(404);
    expect((await unvote(bobToken, MISSING_ID)).status).toBe(404);
    expect(await count("comment_votes")).toBe(0);
  });

  it.each([[2], [0], [-2], ["1"], [null], [{ $gt: 0 }]])("rejects a vote value of %j with 400", async (value) => {
    const id = await commentId(aliceToken);
    expect((await vote(bobToken, id, value)).status).toBe(400);
    expect(await count("comment_votes")).toBe(0);
  });

  it("rejects an id that is not a UUID with 400", async () => {
    expect((await vote(bobToken, "not-a-uuid", 1)).status).toBe(400);
  });

  it("parallel votes from one user leave exactly one vote row (no double voting under a race)", async () => {
    const id = await commentId(aliceToken);
    const results = await Promise.all([1, -1, 1, -1, 1].map((v) => vote(bobToken, id, v)));
    expect(results.every((r) => r.status === 200)).toBe(true);
    expect(await count("comment_votes")).toBe(1);
  });
});
