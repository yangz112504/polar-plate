import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import request from "supertest";
import { createApp } from "../../src/app";
import { createRatingRepository } from "../../src/ratings/ratingRepository";
import { createTestDb } from "../helpers/testDb";
import { resetDb } from "../helpers/resetDb";

// Step 14, slice 4: replies and @tags on rating comments (SystemDesign.md #46). Replies work like the campus
// ones: one level deep. Only people who can read the thread can be tagged: the rating's owner and their friends.
// ann owns the rating. fay and gus are her friends (not each other's); sam is fay's friend, but not ann's.
const { db, close } = createTestDb();
const ratings = createRatingRepository(db);
/** A fresh app has fresh rate-limit counters, so each test gets its own. */
const newApp = () => createApp({ db, secretKey: "test-secret", now: () => new Date("2026-11-12T15:00:00Z") });
let app = newApp();

type Person = { id: string; username: string; token: string };
type Comment = { id: string; parentId: string | null; body: string; replies: Comment[] };
const UNKNOWN_ID = "00000000-0000-4000-8000-000000000000";
const NOT_FOUND = { message: "Comment not found" };

/** Registers a user through the API and returns what a test needs to act as them. */
async function register(username: string): Promise<Person> {
  const { token } = (await request(app).post("/api/users").send({ username, email: `${username}@example.com`, password: "pw-123456" })).body;
  const me = await request(app).get("/api/users/me").set("Authorization", `Bearer ${token}`);
  return { id: me.body.user.id, username, token };
}
const as = (p: Person) => ({ Authorization: `Bearer ${p.token}` });
/** Makes two people friends: each asks the other. */
async function befriend(a: Person, b: Person): Promise<void> {
  await request(app).put(`/api/friends/${b.id}`).set(as(a));
  await request(app).put(`/api/friends/${a.id}`).set(as(b));
}
const list = (p: Person, id = ratingId) => request(app).get(`/api/rating-comments/${id}`).set(as(p));
const post = (p: Person, body: string, parentId?: unknown, id = ratingId) =>
  request(app).post("/api/rating-comments").set(as(p)).send({ ratingId: id, body, parentId });
const del = (p: Person, commentId: string) => request(app).delete(`/api/rating-comments/${commentId}`).set(as(p));
/** Posts a comment or reply that must succeed, and returns its id. */
async function posted(p: Person, body: string, parentId?: string): Promise<string> {
  const res = await post(p, body, parentId);
  expect(res.status).toBe(201);
  return res.body.id;
}
/** What ann sees, as [comment, [its replies]] texts. */
const threads = async () => (await list(ann)).body.comments.map((c: Comment) => [c.body, c.replies.map((r) => r.body)]);
/** The comment count ann's history reports for the rating. */
const countInHistory = async () => (await request(app).get("/api/users/me/history").set(as(ann))).body.entries[0].commentCount;
/** Saves a rating for ann on any day and returns its id. */
async function rate(serviceDate: string): Promise<string> {
  const { mealId } = await ratings.rateMeal({ userId: ann.id, serviceDate, hall: "Thorne", mealType: "Lunch", score: 4 });
  return (await db.execute<{ id: string }>(sql`SELECT id FROM ratings WHERE user_id = ${ann.id}::uuid AND meal_id = ${mealId}::uuid`))[0].id;
}

let ann: Person, fay: Person, gus: Person, sam: Person, ratingId: string;
beforeEach(async () => {
  await resetDb(db);
  app = newApp();
  [ann, fay, gus, sam] = await Promise.all(["ann", "fay", "gus", "sam"].map(register));
  await befriend(ann, fay);
  await befriend(ann, gus);
  await befriend(fay, sam);
  ratingId = await rate("2026-11-12");
});
afterAll(() => close());

describe("replying", () => {
  it("the owner and friends can answer each other; replies sit under their comment, oldest first", async () => {
    const first = await posted(fay, "Worth the line?");
    const second = await posted(gus, "Nice");
    await posted(ann, "Yes!", first);
    await posted(gus, "Agreed", first);
    await posted(fay, "Hi gus", second);
    expect(await threads()).toEqual([["Worth the line?", ["Yes!", "Agreed"]], ["Nice", ["Hi gus"]]]);
  });

  it("returns the reply in the same shape as the list shows it", async () => {
    const top = await posted(fay, "Worth the line?");
    const res = await post(ann, "Yes!", top);
    expect(res.status).toBe(201);
    expect(res.body).toEqual({
      id: expect.any(String), parentId: top, body: "Yes!", createdAt: expect.any(String),
      author: { id: ann.id, username: "ann" }, isMine: true, canDelete: true, replies: [],
    });
    expect((await list(ann)).body.comments[0].replies).toEqual([res.body]);
  });

  it("a reply to a reply joins the same thread, under the top comment", async () => {
    const top = await posted(fay, "Worth the line?");
    const reply = await posted(ann, "Yes!", top);
    expect((await post(fay, "Going", reply)).body.parentId).toBe(top);
    expect(await threads()).toEqual([["Worth the line?", ["Yes!", "Going"]]]);
  });

  it("returns 404 and saves nothing for a parent that doesn't exist or is on another rating", async () => {
    const elsewhere = (await post(fay, "about yesterday", undefined, await rate("2026-11-11"))).body.id;
    for (const parent of [UNKNOWN_ID, elsewhere]) {
      const res = await post(ann, "lost", parent);
      expect([res.status, res.body]).toEqual([404, NOT_FOUND]);
    }
    expect(await threads()).toEqual([]);
  });

  it("returns 400 for a parent id that is not a uuid", async () => {
    expect((await post(ann, "hi", "lunch")).status).toBe(400);
  });

  it("someone who isn't ann's friend can't reply, even to their own friend's comment", async () => {
    const top = await posted(fay, "Worth the line?");
    const res = await post(sam, "Hi fay", top);
    expect([res.status, res.body]).toEqual([404, { message: "Only friends can see this" }]);
  });

  it("the count in the history includes replies", async () => {
    await posted(ann, "Yes!", await posted(fay, "Worth the line?"));
    expect(await countInHistory()).toBe(2);
  });

  it("keeps the newest 50 replies, oldest first, and replies don't use up the 100 comments", async () => {
    const top = await posted(fay, "top");
    // Written straight to the table to get past the rate limit; 1 second apart so the order is certain.
    await db.execute(sql`
      INSERT INTO rating_comments (rating_id, author_id, parent_id, body, created_at)
      SELECT ${ratingId}::uuid, ${fay.id}::uuid, ${top}::uuid, 'r' || n, now() - (n || ' seconds')::interval FROM generate_series(1, 120) AS n`);
    await posted(gus, "another top");
    const [[, replies], other] = await threads();
    expect([replies.length, replies[0], replies[49]]).toEqual([50, "r50", "r1"]);
    expect(other).toEqual(["another top", []]);
  });
});

describe("deleting with replies", () => {
  it("deleting a comment deletes its replies; deleting a reply keeps the rest", async () => {
    const top = await posted(fay, "top");
    const reply = await posted(gus, "one", top);
    await posted(ann, "two", top);
    expect((await del(gus, reply)).status).toBe(200);
    expect(await threads()).toEqual([["top", ["two"]]]);
    expect((await del(fay, top)).status).toBe(200);
    expect(await threads()).toEqual([]);
    expect(await countInHistory()).toBe(0);
  });

  it("the comment's author can't delete someone else's reply; the rating's owner can", async () => {
    const reply = await posted(gus, "mine", await posted(fay, "top"));
    expect((await del(fay, reply)).body).toEqual(NOT_FOUND);
    const seenBy = async (p: Person) => (await list(p)).body.comments[0].replies[0].canDelete;
    expect([await seenBy(fay), await seenBy(gus), await seenBy(ann)]).toEqual([false, true, true]);
    expect((await del(ann, reply)).status).toBe(200);
  });
});

describe("who can be tagged", () => {
  const person = (p: Person, viewer: Person) => ({ id: p.id, username: p.username, isMe: p.id === viewer.id });

  // toEqual on the whole list: sam (fay's friend, not ann's) or an email would fail the test.
  it("the thread names exactly the people who can read it: the owner and their friends, A-Z", async () => {
    for (const viewer of [ann, fay, gus]) {
      expect((await list(viewer)).body.people).toEqual([ann, fay, gus].map((p) => person(p, viewer)));
    }
  });

  it("open requests don't count, and an unfriended person is gone from the list at once", async () => {
    await request(app).put(`/api/friends/${ann.id}`).set(as(sam)); // sam only asked
    await request(app).delete(`/api/friends/${gus.id}`).set(as(ann));
    expect((await list(ann)).body.people).toEqual([person(ann, ann), person(fay, ann)]);
  });

  it("a stranger gets no names", async () => {
    expect((await list(sam)).body).toEqual({ message: "Only friends can see this" });
  });

  it("naming somebody else is allowed but stays plain text; more than 5 tags is refused", async () => {
    expect((await post(fay, "@sam would like this")).status).toBe(201);
    const res = await post(fay, "@aaa @bbb @ccc @ddd @eee @fff");
    expect([res.status, res.body.message]).toEqual([400, "You can tag at most 5 people in one comment"]);
  });
});
