import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import request from "supertest";
import { createApp } from "../../src/app";
import { createRatingRepository } from "../../src/ratings/ratingRepository";
import { createTestDb } from "../helpers/testDb";
import { resetDb } from "../helpers/resetDb";

// Step 18, slice 1: delete one notification, or all of them (SystemDesign.md #53). Only the notification goes:
// the comment it is about stays, and friend requests are not notifications.
const { db, close } = createTestDb();
// Fixed so comments can be posted (Thursday 2026-11-12, 10:00 ET). `created_at` comes from the database's clock.
const app = createApp({ db, secretKey: "test-secret", now: () => new Date("2026-11-12T15:00:00Z") });

type Person = { id: string; token: string };
type Message = { id: string; body: string };
const NOT_FOUND = { message: "Message not found" };
let ann: Person, ben: Person, cat: Person;
/** Ann's comment, which the others reply to. */
let annsComment: string;

const as = (p: Person) => ({ Authorization: `Bearer ${p.token}` });
/** Registers a user through the API and returns what a test needs to act as them. */
async function register(username: string): Promise<Person> {
  const res = await request(app).post("/api/users").send({ username, email: `${username}@example.com`, password: "pw-123456" });
  const me = await request(app).get("/api/users/me").set("Authorization", `Bearer ${res.body.token}`);
  return { id: me.body.user.id, token: res.body.token };
}
/** Posts a campus comment, or a reply when `parentId` is given, and returns its id. */
async function comment(by: Person, body: string, parentId?: string): Promise<string> {
  const res = await request(app).post("/api/comments").set(as(by)).send({ hall: "Thorne", meal: "Lunch", body, parentId });
  expect(res.status).toBeLessThan(300);
  return res.body.id;
}
/** Makes two people friends: each asks the other. */
async function befriend(a: Person, b: Person): Promise<void> {
  await request(app).put(`/api/friends/${b.id}`).set(as(a)).expect(200);
  await request(app).put(`/api/friends/${a.id}`).set(as(b)).expect(200);
}
const getMessages = (p: Person) => request(app).get("/api/messages").set(as(p)).expect(200);
const inbox = async (p: Person): Promise<Message[]> => (await getMessages(p)).body.messages;
const texts = async (p: Person) => (await inbox(p)).map((m) => m.body);
const deleteOne = (p: Person, id: string) => request(app).delete(`/api/messages/${id}`).set(as(p));
const deleteAll = (p: Person, query: object) => request(app).delete("/api/messages").query(query).set(as(p));

beforeEach(async () => {
  await resetDb(db);
  [ann, ben, cat] = await Promise.all([register("ann"), register("ben"), register("cat")]);
  annsComment = await comment(ann, "Great soup");
  await comment(ben, "Agreed", annsComment);
  await comment(cat, "Me too", annsComment);
  expect(await texts(ann)).toEqual(["Me too", "Agreed"]);
});
afterAll(() => close());

describe("DELETE /api/messages/:messageId", () => {
  it("returns 401 without a token and 400 for an id that isn't one", async () => {
    const [{ id }] = await inbox(ann);
    expect((await request(app).delete(`/api/messages/${id}`)).status).toBe(401);
    expect((await deleteOne(ann, "nope")).status).toBe(400);
    expect(await texts(ann)).toHaveLength(2);
  });

  it("deletes that one only, and an unread one no longer counts", async () => {
    const [newest] = await inbox(ann);
    expect((await deleteOne(ann, newest.id)).status).toBe(204);
    expect(await texts(ann)).toEqual(["Agreed"]);
    expect((await request(app).get("/api/messages/unread-count").set(as(ann))).body).toEqual({ count: 1 });
  });

  it("keeps the comment it was about", async () => {
    const [newest] = await inbox(ann);
    await deleteOne(ann, newest.id).expect(204);
    const kept = await db.execute<{ body: string }>(sql`SELECT body FROM comments ORDER BY created_at`);
    expect(kept.map((c) => c.body)).toEqual(["Great soup", "Agreed", "Me too"]);
  });

  // The same answer for all, so nobody can find out which messages other people have.
  it("answers 404 for someone else's (which stays), a deleted one and an unknown one", async () => {
    const [newest] = await inbox(ann);
    const foreign = await deleteOne(ben, newest.id);
    expect([foreign.status, foreign.body]).toEqual([404, NOT_FOUND]);
    expect(await texts(ann)).toEqual(["Me too", "Agreed"]);
    await deleteOne(ann, newest.id).expect(204);
    expect((await deleteOne(ann, newest.id)).status).toBe(404);
    expect((await deleteOne(ann, "3f2b8c1e-0000-4000-8000-000000000001")).status).toBe(404);
  });
});

describe("DELETE /api/messages?upTo=", () => {
  const upToNow = async (p: Person) => ({ upTo: (await getMessages(p)).body.asOf as string });

  it("returns 401 without a token", async () => {
    expect((await request(app).delete("/api/messages").query(await upToNow(ann))).status).toBe(401);
    expect(await texts(ann)).toHaveLength(2);
  });

  // Required, so a request that forgets the time can't delete more than the page showed.
  it.each([{}, { upTo: "yesterday" }, { upTo: "" }])("returns 400 for %j and deletes nothing", async (query) => {
    expect((await deleteAll(ann, query)).status).toBe(400);
    expect(await texts(ann)).toHaveLength(2);
  });

  it("deletes all of yours, also those beyond the first page, and nobody else's", async () => {
    // 21 more tags of ann, so there are 23 and a page holds 20. Ben gets one of his own.
    for (let i = 0; i < 21; i++) {
      await db.execute(sql`
        WITH c AS (INSERT INTO comments (user_id, meal_id, body) SELECT ${ben.id}::uuid, id, ${`tag ${i}`} FROM meals LIMIT 1 RETURNING id)
        INSERT INTO notifications (recipient_id, comment_id, kind) SELECT ${ann.id}::uuid, id, 'mention' FROM c`);
    }
    await comment(ann, "@ben come along");
    expect((await getMessages(ann)).body.nextCursor).not.toBeNull();
    expect((await deleteAll(ann, await upToNow(ann))).status).toBe(204);
    expect((await getMessages(ann)).body).toMatchObject({ messages: [], nextCursor: null });
    expect(await texts(ben)).toEqual(["@ben come along"]);
  });

  it("keeps what arrived after the list was loaded, because it was never on screen", async () => {
    const loaded = await upToNow(ann);
    await comment(ben, "One more thing", annsComment);
    await deleteAll(ann, loaded).expect(204);
    expect(await texts(ann)).toEqual(["One more thing"]);
  });

  it("keeps friend requests, and is fine with nothing to delete", async () => {
    await request(app).put(`/api/friends/${ann.id}`).set(as(cat)).expect(200);
    await deleteAll(ann, await upToNow(ann)).expect(204);
    await deleteAll(ann, await upToNow(ann)).expect(204);
    expect((await request(app).get("/api/friends").set(as(ann))).body.incoming).toEqual([{ id: cat.id, username: "cat" }]);
  });

  // An unfriend hides messages about ratings without deleting them. "All" must include those, or they would
  // reappear in a cleared list when the two become friends again.
  it("also deletes messages hidden by an unfriend", async () => {
    await befriend(ann, ben);
    await createRatingRepository(db).rateMeal({ userId: ann.id, serviceDate: "2026-11-03", hall: "Thorne", mealType: "Lunch", score: 4 });
    const [{ id: ratingId }] = await db.execute<{ id: string }>(sql`SELECT id FROM ratings WHERE user_id = ${ann.id}::uuid`);
    await request(app).post("/api/rating-comments").set(as(ann)).send({ ratingId, body: "@ben look" }).expect(201);
    expect(await texts(ben)).toEqual(["@ben look"]);
    await request(app).delete(`/api/friends/${ann.id}`).set(as(ben)).expect(200);
    expect(await texts(ben)).toEqual([]);
    await deleteAll(ben, await upToNow(ben)).expect(204);
    await befriend(ann, ben);
    expect(await texts(ben)).toEqual([]);
  });
});
