import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import request from "supertest";
import { createApp } from "../../src/app";
import { createRatingRepository } from "../../src/ratings/ratingRepository";
import { createTestDb } from "../helpers/testDb";
import { resetDb } from "../helpers/resetDb";

// Step 14, slice 2: comments on a rating, for its owner and the owner's friends only (SystemDesign.md #46).
// ann owns the rating. fay and gus are her friends (not each other's), sam is a stranger, ivy asked ann, ann asked oli.
const { db, close } = createTestDb();
const ratings = createRatingRepository(db);
/** A fresh app has fresh rate-limit counters, so each test gets its own. */
const newApp = () => createApp({ db, secretKey: "test-secret", now: () => new Date("2026-11-12T15:00:00Z") });
let app = newApp();

type Person = { id: string; username: string; token: string };
type Comment = { id: string; body: string };
const UNKNOWN_ID = "00000000-0000-4000-8000-000000000000";
const PRIVATE = { message: "Only friends can see this" };
const NOT_FOUND = { message: "Comment not found" };

/** Registers a user through the API and returns what a test needs to act as them. */
async function register(username: string): Promise<Person> {
  const { token } = (await request(app).post("/api/users").send({ username, email: `${username}@example.com`, password: "pw-123456" })).body;
  const me = await request(app).get("/api/users/me").set("Authorization", `Bearer ${token}`);
  return { id: me.body.user.id, username, token };
}
const as = (p: Person) => ({ Authorization: `Bearer ${p.token}` });
const ask = (from: Person, to: Person) => request(app).put(`/api/friends/${to.id}`).set(as(from));
/** Makes two people friends: each asks the other. */
async function befriend(a: Person, b: Person): Promise<void> {
  await ask(a, b);
  await ask(b, a);
}
const unfriend = (a: Person, b: Person) => request(app).delete(`/api/friends/${b.id}`).set(as(a));
const list = (p: Person, id = ratingId) => request(app).get(`/api/rating-comments/${id}`).set(as(p));
const post = (p: Person, body: unknown, id: unknown = ratingId) =>
  request(app).post("/api/rating-comments").set(as(p)).send({ ratingId: id, body });
const del = (p: Person, commentId: string) => request(app).delete(`/api/rating-comments/${commentId}`).set(as(p));
/** Posts a comment that must succeed, and returns its id. */
async function posted(p: Person, body: string, id = ratingId): Promise<string> {
  const res = await post(p, body, id);
  expect(res.status).toBe(201);
  return res.body.id;
}
/** What ann sees in the thread, top to bottom. */
const bodies = async (id = ratingId) => (await list(ann, id)).body.comments.map((c: Comment) => c.body);
/** Comments in the table, whoever may see them. */
const stored = async () => (await db.execute(sql`SELECT count(*)::int AS n FROM rating_comments`))[0].n;
/** Saves a rating on any day (the API only allows today) and returns the ids of the rating and its meal. */
async function rate(p: Person, serviceDate: string, score = 4): Promise<{ ratingId: string; mealId: string }> {
  const { mealId } = await ratings.rateMeal({ userId: p.id, serviceDate, hall: "Thorne", mealType: "Lunch", score });
  const rows = await db.execute<{ id: string }>(sql`SELECT id FROM ratings WHERE user_id = ${p.id}::uuid AND meal_id = ${mealId}::uuid`);
  return { ratingId: rows[0].id, mealId };
}

let ann: Person, fay: Person, gus: Person, sam: Person, ivy: Person, oli: Person;
let ratingId: string, mealId: string;
beforeEach(async () => {
  await resetDb(db);
  app = newApp();
  [ann, fay, gus, sam, ivy, oli] = await Promise.all(["ann", "fay", "gus", "sam", "ivy", "oli"].map(register));
  await befriend(ann, fay);
  await befriend(ann, gus);
  await ask(ivy, ann);
  await ask(ann, oli);
  ({ ratingId, mealId } = await rate(ann, "2026-11-12"));
});
afterAll(() => close());

describe("who may read and write", () => {
  it("returns 401 on every route without a token", async () => {
    expect((await request(app).get(`/api/rating-comments/${ratingId}`)).status).toBe(401);
    expect((await request(app).post("/api/rating-comments").send({ ratingId, body: "hi" })).status).toBe(401);
    expect((await request(app).delete(`/api/rating-comments/${UNKNOWN_ID}`)).status).toBe(401);
  });

  it("the owner and every friend read the same thread, also friends who don't know each other", async () => {
    await posted(fay, "Worth the line?");
    await posted(ann, "Yes!");
    await posted(gus, "Going now");
    for (const viewer of [ann, fay, gus]) {
      const res = await list(viewer);
      expect(res.status).toBe(200);
      expect(res.body.comments.map((c: Comment) => c.body)).toEqual(["Worth the line?", "Yes!", "Going now"]);
    }
  });

  // 404 and not 403: the frontend logs the user out on every 403.
  it("strangers and both sides of an open request get 404 and can't post", async () => {
    await posted(fay, "secret");
    for (const outsider of [sam, ivy, oli]) {
      const read = await list(outsider);
      expect([read.status, read.body]).toEqual([404, PRIVATE]);
      const write = await post(outsider, "let me in");
      expect([write.status, write.body]).toEqual([404, PRIVATE]);
    }
    expect(await stored()).toBe(1);
  });

  it("a friend of a friend is still a stranger", async () => {
    await befriend(fay, sam);
    expect((await list(sam)).body).toEqual(PRIVATE);
  });

  it("a rating that doesn't exist gives the same answer as one you may not see", async () => {
    for (const res of [await list(ann, UNKNOWN_ID), await post(ann, "hi", UNKNOWN_ID)]) {
      expect([res.status, res.body]).toEqual([404, PRIVATE]);
    }
  });

  it("what counts is the rating's owner: commenting on ann's rating opens nothing of fay's", async () => {
    await posted(fay, "hi ann");
    const fays = await rate(fay, "2026-11-12");
    expect((await list(gus, fays.ratingId)).status).toBe(404);
    expect((await list(ann, fays.ratingId)).status).toBe(200);
  });
});

describe("GET /api/rating-comments/:ratingId", () => {
  it("is empty when nobody has commented", async () => {
    expect((await list(ann)).body.comments).toEqual([]);
  });

  // toEqual on the whole comment: any extra field (an email, say) fails the test.
  it("sends author, time, and what this viewer may do: delete your own, or anything on your own rating", async () => {
    await posted(fay, "Worth the line?");
    const comment = { id: expect.any(String), parentId: null, replies: [], body: "Worth the line?", createdAt: expect.any(String), author: { id: fay.id, username: "fay" } };
    expect((await list(fay)).body.comments).toEqual([{ ...comment, isMine: true, canDelete: true }]);
    expect((await list(ann)).body.comments).toEqual([{ ...comment, isMine: false, canDelete: true }]);
    expect((await list(gus)).body.comments).toEqual([{ ...comment, isMine: false, canDelete: false }]);
  });

  it("only lists this rating's comments", async () => {
    const other = await rate(ann, "2026-11-11");
    await posted(fay, "about yesterday", other.ratingId);
    await posted(fay, "about today");
    expect(await bodies()).toEqual(["about today"]);
    expect(await bodies(other.ratingId)).toEqual(["about yesterday"]);
  });

  it("returns the 100 newest, oldest first", async () => {
    // Written straight to the table to get past the rate limit; 1 second apart so the order is certain.
    await db.execute(sql`
      INSERT INTO rating_comments (rating_id, author_id, body, created_at)
      SELECT ${ratingId}::uuid, ${fay.id}::uuid, 'c' || n, now() - (n || ' seconds')::interval FROM generate_series(1, 101) AS n`);
    const shown = await bodies();
    expect(shown).toHaveLength(100);
    expect([shown[0], shown[99]]).toEqual(["c100", "c1"]); // c101, the oldest, is left out
  });

  it("returns 400 for an id that is not a uuid", async () => {
    const res = await list(ann, "lunch");
    expect([res.status, res.body.message]).toEqual([400, "Invalid rating id"]);
  });
});

describe("POST /api/rating-comments", () => {
  it("saves a trimmed comment and returns it in the same shape as the list", async () => {
    const res = await post(fay, "  Worth the line?  ");
    expect(res.status).toBe(201);
    expect(res.body.body).toBe("Worth the line?");
    expect((await list(fay)).body.comments).toEqual([res.body]);
  });

  it("works on a rating from an earlier day", async () => {
    const older = await rate(ann, "2026-10-01");
    await posted(gus, "old but gold", older.ratingId);
    expect(await bodies(older.ratingId)).toEqual(["old but gold"]);
  });

  it("stores markup as plain text, unchanged", async () => {
    await posted(fay, "<b>hi</b> & bye");
    expect(await bodies()).toEqual(["<b>hi</b> & bye"]);
  });

  it("accepts exactly 500 characters, counted after trimming, and refuses 501 and blank ones", async () => {
    await posted(fay, ` ${"a".repeat(500)} `);
    const long = await post(fay, "b".repeat(501));
    expect([long.status, long.body.message]).toEqual([400, "Comment must be 500 characters or fewer"]);
    const blank = await post(fay, "   ");
    expect([blank.status, blank.body.message]).toEqual([400, "Comment can't be empty"]);
    expect(await stored()).toBe(1);
  });

  it.each([undefined, null, 5, { $ne: null }, "a\u0000b"])("returns 400 for the comment %j", async (body) => {
    expect((await post(fay, body)).status).toBe(400);
    expect(await stored()).toBe(0);
  });

  it.each([undefined, 5, "lunch"])("returns 400 for the rating id %j", async (id) => {
    // Sent directly: post() would replace undefined by the real rating.
    const res = await request(app).post("/api/rating-comments").set(as(fay)).send({ ratingId: id, body: "hi" });
    expect(res.status).toBe(400);
  });

  it("allows 5 comments a minute per user; the 6th gets 429, and others can still post", async () => {
    for (let i = 0; i < 5; i++) await posted(fay, `c${i}`);
    const res = await post(fay, "one too many");
    expect([res.status, res.body.message]).toEqual([429, "You're commenting too fast. Try again in a minute."]);
    await posted(gus, "still allowed");
    expect(await stored()).toBe(6);
  });

  it("the database itself refuses an empty comment or one over 500 characters", async () => {
    for (const bad of ["", "c".repeat(501)]) {
      const error = await db
        .execute(sql`INSERT INTO rating_comments (rating_id, author_id, body) VALUES (${ratingId}::uuid, ${fay.id}::uuid, ${bad})`)
        .then(() => null, (e: { cause?: { constraint_name?: string } }) => e);
      expect(error?.cause?.constraint_name).toBe("rating_comments_body_length");
    }
  });
});

describe("DELETE /api/rating-comments/:commentId", () => {
  it("you can delete your own comment, and only that one goes", async () => {
    const id = await posted(fay, "oops");
    await posted(fay, "keep");
    const res = await del(fay, id);
    expect([res.status, res.body]).toEqual([200, { id, deleted: true }]);
    expect(await bodies()).toEqual(["keep"]);
  });

  it("the rating's owner can delete anyone's comment on it", async () => {
    expect((await del(ann, await posted(fay, "rude"))).status).toBe(200);
    expect(await bodies()).toEqual([]);
  });

  it("nobody else can: not another friend, not a stranger; it looks like a missing comment", async () => {
    const id = await posted(fay, "stays");
    for (const other of [gus, sam]) {
      const res = await del(other, id);
      expect([res.status, res.body]).toEqual([404, NOT_FOUND]);
    }
    expect((await del(ann, UNKNOWN_ID)).body).toEqual(NOT_FOUND);
    expect(await bodies()).toEqual(["stays"]);
  });

  it("owning a rating gives no power over comments on someone else's", async () => {
    await rate(gus, "2026-11-12");
    const id = await posted(fay, "on ann's rating");
    expect((await del(gus, id)).status).toBe(404);
  });

  it("returns 400 for an id that is not a uuid", async () => {
    const res = await del(ann, "lunch");
    expect([res.status, res.body.message]).toEqual([400, "Invalid comment id"]);
  });
});

describe("unfriending", () => {
  it("shuts that person out at once; their comments stay until the owner deletes them", async () => {
    const id = await posted(fay, "from before");
    await unfriend(ann, fay);
    expect((await list(fay)).body).toEqual(PRIVATE);
    expect((await post(fay, "one more")).body).toEqual(PRIVATE);
    expect((await del(fay, id)).body).toEqual(NOT_FOUND);
    expect(await bodies()).toEqual(["from before"]);
    expect((await del(ann, id)).status).toBe(200);
  });
});

describe("comments and their rating", () => {
  it("changing the score keeps them; deleting the rating deletes them", async () => {
    await posted(fay, "why so low?");
    await rate(ann, "2026-11-12", 5);
    expect(await bodies()).toEqual(["why so low?"]);
    expect((await request(app).delete(`/api/ratings/${mealId}`).set(as(ann))).status).toBe(200);
    expect(await stored()).toBe(0);
    expect((await list(ann)).status).toBe(404);
  });

  it("the history carries each rating's id and comment count, for you and for a friend", async () => {
    const older = await rate(ann, "2026-11-11");
    await posted(fay, "one");
    await posted(ann, "two");
    const expected = [[ratingId, 2], [older.ratingId, 0]];
    for (const [viewer, path] of [[ann, "me"], [fay, ann.id]] as const) {
      const { entries, total } = (await request(app).get(`/api/users/${path}/history`).set(as(viewer))).body;
      expect(entries.map((e: { ratingId: string; commentCount: number }) => [e.ratingId, e.commentCount])).toEqual(expected);
      expect(total).toBe(2); // counting comments must not count a rating twice
    }
  });

  it("they stay out of the meal's campus-wide comments", async () => {
    await posted(fay, "friends only");
    const res = await request(app).get("/api/comments/Thorne/Lunch").set(as(sam));
    expect(res.status).toBe(200);
    expect(res.text).not.toContain("friends only");
  });
});
