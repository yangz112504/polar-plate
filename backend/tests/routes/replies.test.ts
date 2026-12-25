import { afterAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { sql } from "drizzle-orm";
import { createApp } from "../../src/app";
import { createTestDb } from "../helpers/testDb";
import { insertMeal } from "../helpers/insertMeal";
import { resetDb } from "../helpers/resetDb";

// Step 10, slice 1: one-level replies. A reply is a comment whose parent is a top comment.
const { db, close } = createTestDb();

// Fixed clock: Thursday 2026-11-12, 10:00 ET (weekday: Breakfast/Lunch/Dinner).
const DATE = "2026-11-12";
const app = createApp({ db, secretKey: "test-secret", now: () => new Date("2026-11-12T15:00:00Z") });

const meal = { hall: "Thorne", meal: "Lunch" };
const MISSING_ID = "00000000-0000-4000-8000-000000000000";
let aliceToken: string;
let bobToken: string;

/** The parts of an API comment these tests look at. */
type ApiComment = { id: string; body: string; parentId: string | null; replies: ApiComment[] };

/** Registers a user through the API and returns their JWT. */
async function register(username: string): Promise<string> {
  const res = await request(app).post("/api/users").send({ username, email: `${username}@example.com`, password: "pw-123456" });
  return res.body.token;
}
/** Looks up a user's id straight from the DB. */
const userId = async (username: string): Promise<string> =>
  (await db.execute<{ id: string }>(sql`SELECT id FROM users WHERE username = ${username}`))[0].id;
const post = (token: string, body: object) =>
  request(app).post("/api/comments").set("Authorization", `Bearer ${token}`).send({ ...meal, ...body });
/** Posts a top comment, or a reply when `parentId` is given, and returns its id. */
const commentId = async (token: string, body: string, parentId?: string): Promise<string> =>
  (await post(token, { body, parentId })).body.id;
/** Loads Thorne Lunch's comments as seen by `token`. */
const list = async (token: string): Promise<ApiComment[]> =>
  (await request(app).get("/api/comments/Thorne/Lunch").set("Authorization", `Bearer ${token}`)).body.comments;
const del = (token: string, id: string) => request(app).delete(`/api/comments/${id}`).set("Authorization", `Bearer ${token}`);
const count = async (table: "comments" | "comment_votes") =>
  (await db.execute(sql.raw(`SELECT count(*)::int AS n FROM ${table}`)))[0].n;

beforeEach(async () => {
  await resetDb(db);
  aliceToken = await register("alice");
  bobToken = await register("bob");
});
afterAll(() => close());

describe("POST /api/comments with parentId", () => {
  it("creates a reply and returns it with its top comment's id", async () => {
    const top = await commentId(aliceToken, "Great soup");
    const res = await post(bobToken, { body: "Agreed", parentId: top });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({
      body: "Agreed",
      parentId: top,
      author: { id: await userId("bob"), username: "bob" },
      upvotes: 0,
      downvotes: 0,
      myVote: 0,
      isMine: true,
    });
  });

  it("a comment without parentId is a top comment (parentId null, no replies)", async () => {
    const res = await post(aliceToken, { body: "Great soup" });
    expect(res.body).toMatchObject({ parentId: null, replies: [] });
  });

  it("a reply to a reply joins the same thread, under the top comment (one level only)", async () => {
    const top = await commentId(aliceToken, "top");
    const first = await commentId(bobToken, "first reply", top);
    const res = await post(aliceToken, { body: "reply to the reply", parentId: first });
    expect(res.status).toBe(201);
    expect(res.body.parentId).toBe(top);
    const comments = await list(aliceToken);
    expect(comments).toHaveLength(1);
    expect(comments[0].replies.map((r) => r.body)).toEqual(["first reply", "reply to the reply"]);
  });

  it("returns 404 and stores nothing when the parent does not exist", async () => {
    const res = await post(aliceToken, { body: "hello?", parentId: MISSING_ID });
    expect(res.status).toBe(404);
    expect(await count("comments")).toBe(0);
  });

  it("returns 404 when the parent belongs to another hall's meal", async () => {
    const other = (await post(aliceToken, { hall: "Moulton", body: "at Moulton" })).body.id;
    expect((await post(bobToken, { body: "wrong hall", parentId: other })).status).toBe(404);
    expect(await count("comments")).toBe(1);
  });

  it("returns 404 when the parent is from an earlier day (only today's meals take replies)", async () => {
    const yesterday = await insertMeal(db, "2026-11-11", "Thorne", "Lunch");
    const rows = await db.execute<{ id: string }>(sql`
      INSERT INTO comments (user_id, meal_id, body) VALUES (${await userId("alice")}::uuid, ${yesterday}::uuid, 'old') RETURNING id`);
    expect((await post(bobToken, { body: "too late", parentId: rows[0].id })).status).toBe(404);
    expect(await count("comments")).toBe(1);
  });

  it.each([
    ["not a UUID", "abc"],
    ["a number", 7],
    ["an operator object", { $ne: 1 }],
  ])("rejects a parentId that is %s with 400", async (_label, parentId) => {
    expect((await post(aliceToken, { body: "hi", parentId })).status).toBe(400);
    expect(await count("comments")).toBe(0);
  });

  it("replies have the same 1-500 character rule", async () => {
    const top = await commentId(aliceToken, "top");
    expect((await post(bobToken, { body: "  ", parentId: top })).status).toBe(400);
    expect((await post(bobToken, { body: "a".repeat(501), parentId: top })).status).toBe(400);
  });

  it("replies count toward the same 5-a-minute limit as comments", async () => {
    const top = await commentId(aliceToken, "top");
    for (let i = 0; i < 4; i++) expect((await post(aliceToken, { body: `r${i}`, parentId: top })).status).toBe(201);
    expect((await post(aliceToken, { body: "one too many", parentId: top })).status).toBe(429);
  });
});

describe("GET /api/comments/:hall/:meal with replies", () => {
  it("nests replies oldest first under their own comment, while top comments stay newest first", async () => {
    const a = await commentId(aliceToken, "A");
    const b = await commentId(aliceToken, "B");
    await commentId(bobToken, "A1", a);
    await commentId(bobToken, "B1", b);
    await commentId(aliceToken, "A2", a);
    const comments = await list(aliceToken);
    expect(comments.map((c) => c.body)).toEqual(["B", "A"]);
    expect(comments[0].replies.map((r) => r.body)).toEqual(["B1"]);
    expect(comments[1].replies.map((r) => r.body)).toEqual(["A1", "A2"]);
  });

  it("gives each reply its own votes, myVote and isMine for the viewer", async () => {
    const top = await commentId(aliceToken, "top");
    const reply = await commentId(bobToken, "reply", top);
    await request(app).put(`/api/comments/${reply}/vote`).set("Authorization", `Bearer ${aliceToken}`).send({ value: 1 });
    const seenByAlice = (await list(aliceToken))[0];
    expect(seenByAlice).toMatchObject({ upvotes: 0, myVote: 0, isMine: true });
    expect(seenByAlice.replies[0]).toMatchObject({ upvotes: 1, downvotes: 0, myVote: 1, isMine: false });
    expect((await list(bobToken))[0].replies[0]).toMatchObject({ upvotes: 1, myVote: 0, isMine: true });
  });

  it("keeps the newest 50 replies of a thread, still oldest first", async () => {
    const top = await commentId(aliceToken, "top");
    // Straight to the DB to get past the rate limit; r1 is the newest, r51 the oldest.
    await db.execute(sql`
      INSERT INTO comments (user_id, meal_id, parent_id, body, created_at)
      SELECT user_id, meal_id, id, 'r' || n, created_at + interval '1 hour' - (n || ' seconds')::interval
      FROM comments, generate_series(1, 51) AS n WHERE id = ${top}::uuid`);
    const { replies } = (await list(aliceToken))[0];
    expect(replies).toHaveLength(50);
    expect(replies[0].body).toBe("r50");
    expect(replies[49].body).toBe("r1");
  });

  it("replies do not use up the 100 top comments", async () => {
    const mealId = await insertMeal(db, DATE, "Thorne", "Lunch");
    await db.execute(sql`
      INSERT INTO comments (user_id, meal_id, body)
      SELECT ${await userId("alice")}::uuid, ${mealId}::uuid, 'c' || n FROM generate_series(1, 100) AS n`);
    const target = (await list(aliceToken))[0].id;
    await commentId(bobToken, "a reply", target);
    const comments = await list(aliceToken);
    expect(comments).toHaveLength(100);
    expect(comments.find((c) => c.id === target)?.replies).toHaveLength(1);
  });
});

describe("DELETE /api/comments/:commentId with replies", () => {
  it("deleting a top comment deletes its replies and their votes", async () => {
    const top = await commentId(aliceToken, "top");
    const reply = await commentId(bobToken, "reply", top);
    await request(app).put(`/api/comments/${reply}/vote`).set("Authorization", `Bearer ${aliceToken}`).send({ value: 1 });
    expect((await del(aliceToken, top)).status).toBe(200);
    expect(await count("comments")).toBe(0);
    expect(await count("comment_votes")).toBe(0);
  });

  it("deleting a reply keeps the top comment and the other replies", async () => {
    const top = await commentId(aliceToken, "top");
    const reply = await commentId(bobToken, "delete me", top);
    await commentId(aliceToken, "keep me", top);
    expect((await del(bobToken, reply)).status).toBe(200);
    expect((await list(aliceToken))[0].replies.map((r) => r.body)).toEqual(["keep me"]);
  });

  it("the top comment's author can't delete someone else's reply", async () => {
    const top = await commentId(aliceToken, "top");
    const reply = await commentId(bobToken, "bob's", top);
    expect((await del(aliceToken, reply)).status).toBe(404);
    expect(await count("comments")).toBe(2);
  });
});
