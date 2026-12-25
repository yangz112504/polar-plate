import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { sql } from "drizzle-orm";
import request from "supertest";
import { createApp } from "../../src/app";
import { createRatingRepository } from "../../src/ratings/ratingRepository";
import { createTestDb } from "../helpers/testDb";
import { resetDb } from "../helpers/resetDb";

// Step 14, slice 5: a comment on a rating puts a message in the inbox of the rating's owner, and of whoever it
// answers or tags. They sit in the same list as the campus replies and tags (SystemDesign.md #46).
// ann owns the rating. fay and gus are her friends; sam is fay's friend, but not ann's.
const { db, close } = createTestDb();
const ratings = createRatingRepository(db);
const NOW = new Date("2026-11-12T15:00:00Z");
const DAY_MS = 24 * 60 * 60 * 1000;
/** A fresh app has fresh rate-limit counters, so each test gets its own. */
const newApp = () => createApp({ db, secretKey: "test-secret", now: () => NOW });
let app = newApp();

type Person = { id: string; username: string; token: string };
type Message = { id: string; kind: string; body: string; read: boolean };
const NOT_FOUND = { message: "Message not found" };

/** Registers a user through the API and returns what a test needs to act as them. */
async function register(username: string): Promise<Person> {
  const { token } = (await request(app).post("/api/users").send({ username, email: `${username}@example.com`, password: "pw-123456" })).body;
  const me = await request(app).get("/api/users/me").set("Authorization", `Bearer ${token}`);
  return { id: me.body.user.id, username, token };
}
const as = (p: Person) => ({ Authorization: `Bearer ${p.token}` });
const get = (p: Person, path: string) => request(app).get(path).set(as(p));
/** Makes two people friends: each asks the other. */
async function befriend(a: Person, b: Person): Promise<void> {
  await request(app).put(`/api/friends/${b.id}`).set(as(a));
  await request(app).put(`/api/friends/${a.id}`).set(as(b));
}
const unfriend = (a: Person, b: Person) => request(app).delete(`/api/friends/${b.id}`).set(as(a));
/** Comments on ann's rating, or answers `parentId`; returns the new comment's id. */
async function comment(p: Person, body: string, parentId?: string): Promise<string> {
  const res = await request(app).post("/api/rating-comments").set(as(p)).send({ ratingId, body, parentId });
  expect(res.status).toBe(201);
  return res.body.id;
}
const inbox = async (p: Person): Promise<Message[]> => (await get(p, "/api/messages")).body.messages;
/** The inbox as [kind, text] pairs, newest first. */
const kinds = async (p: Person) => (await inbox(p)).map((m) => [m.kind, m.body]);
const unread = async (p: Person): Promise<number> => (await get(p, "/api/messages/unread-count")).body.count;
const thread = (p: Person, id: string) => get(p, `/api/messages/${id}/thread`);
const markRead = (p: Person, id: string) => request(app).put(`/api/messages/${id}/read`).set(as(p));
const stored = async () => (await db.execute(sql`SELECT count(*)::int AS n FROM notifications`))[0].n;

let ann: Person, fay: Person, gus: Person, sam: Person, ratingId: string, mealId: string;
beforeEach(async () => {
  await resetDb(db);
  app = newApp();
  [ann, fay, gus, sam] = await Promise.all(["ann", "fay", "gus", "sam"].map(register));
  await befriend(ann, fay);
  await befriend(ann, gus);
  await befriend(fay, sam);
  ({ mealId } = await ratings.rateMeal({ userId: ann.id, serviceDate: "2026-11-03", hall: "Thorne", mealType: "Lunch", score: 4.5 }));
  ratingId = (await db.execute<{ id: string }>(sql`SELECT id FROM ratings WHERE user_id = ${ann.id}::uuid`))[0].id;
});
afterEach(() => vi.restoreAllMocks());
afterAll(() => close());

describe("who gets a message", () => {
  it("the rating's owner, for a comment on it, also when the meal was days ago", async () => {
    await comment(fay, "Worth the line?");
    expect(await inbox(ann)).toEqual([{
      id: expect.any(String), kind: "comment", createdAt: expect.any(String), read: false, body: "Worth the line?",
      from: { id: fay.id, username: "fay" }, meal: { date: "2026-11-03", hall: "Thorne", meal: "Lunch" },
      ratingOwner: { id: ann.id, username: "ann", isMe: true },
    }]);
    expect(await unread(ann)).toBe(1);
    expect(await inbox(gus)).toEqual([]); // reading along is not enough
  });

  it("the person who is answered, so fay learns that ann replied; it says whose rating it is", async () => {
    await comment(ann, "Yes!", await comment(fay, "Worth the line?"));
    expect(await kinds(fay)).toEqual([["reply", "Yes!"]]);
    expect((await inbox(fay))[0]).toMatchObject({ ratingOwner: { id: ann.id, username: "ann", isMe: false } });
  });

  it("whoever is tagged, together with the owner and the comment's author", async () => {
    await comment(gus, "@ann @fay go!", await comment(fay, "Worth the line?"));
    // One message each, with the most personal reason: reply, then mention, then comment.
    expect(await kinds(fay)).toEqual([["reply", "@ann @fay go!"]]);
    expect(await kinds(ann)).toEqual([["mention", "@ann @fay go!"], ["comment", "Worth the line?"]]);
  });

  it("never yourself", async () => {
    await comment(ann, "@ann note to self", await comment(ann, "my own rating"));
    expect(await stored()).toBe(0);
  });

  it("nobody who can't read the thread: not a stranger who is tagged, not an unfriended person who is answered", async () => {
    await comment(fay, "@sam would like this");
    expect(await inbox(sam)).toEqual([]);
    const gussed = await comment(gus, "hello");
    await unfriend(ann, gus);
    await comment(fay, "@gus are you there?", gussed);
    expect(await stored()).toBe(3); // ann's three; none for sam or gus
  });

  it("the comment and its messages are saved together or not at all", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {}); // the app logs the forced failure
    await db.execute(sql`ALTER TABLE notifications ADD CONSTRAINT test_always_fails CHECK (false) NOT VALID`);
    try {
      expect((await request(app).post("/api/rating-comments").set(as(fay)).send({ ratingId, body: "hi" })).status).toBe(500);
    } finally {
      await db.execute(sql`ALTER TABLE notifications DROP CONSTRAINT test_always_fails`);
    }
    expect((await get(ann, `/api/rating-comments/${ratingId}`)).body.comments).toEqual([]);
  });
});

describe("in the same inbox as campus replies and tags", () => {
  it("both kinds are listed together, newest first, and counted together", async () => {
    await comment(fay, "on the rating");
    await request(app).post("/api/comments").set(as(gus)).send({ hall: "Thorne", meal: "Lunch", body: "@ann on campus" });
    expect(await kinds(ann)).toEqual([["mention", "@ann on campus"], ["comment", "on the rating"]]);
    expect(await unread(ann)).toBe(2);
  });

  it("opening Notifications clears the number; reading one marks only that one", async () => {
    await comment(fay, "one");
    await comment(fay, "two");
    const [newest] = await inbox(ann);
    expect((await markRead(ann, newest.id)).status).toBe(200);
    expect((await inbox(ann)).map((m) => m.read)).toEqual([true, false]);
    const { asOf } = (await get(ann, "/api/messages")).body;
    await request(app).put("/api/notifications/seen").set(as(ann)).send({ upTo: asOf });
    expect(await unread(ann)).toBe(0);
  });

  it("never expires: a year later, and after a new comment, it is still listed and can be opened", async () => {
    await comment(fay, "old");
    await db.execute(sql`UPDATE notifications SET created_at = ${new Date(NOW.getTime() - 365 * DAY_MS).toISOString()}::timestamptz`);
    await comment(gus, "new");
    expect(await kinds(ann)).toEqual([["comment", "new"], ["comment", "old"]]);
    expect(await unread(ann)).toBe(2);
    expect((await thread(ann, (await inbox(ann))[1].id)).status).toBe(200);
  });

  it("older pages hold both kinds too, and leave out what an unfriend has hidden", async () => {
    await request(app).post("/api/comments").set(as(sam)).send({ hall: "Thorne", meal: "Lunch", body: "@fay on campus" });
    await db.execute(sql`UPDATE notifications SET created_at = now() - interval '1 hour'`);
    // 21 messages about ann's rating, one second apart; c1 is the newest.
    await db.execute(sql`
      WITH c AS (
        INSERT INTO rating_comments (rating_id, author_id, body, created_at)
        SELECT ${ratingId}::uuid, ${ann.id}::uuid, 'c' || n, now() - (n || ' seconds')::interval
        FROM generate_series(1, 21) AS n RETURNING id, created_at)
      INSERT INTO notifications (recipient_id, rating_comment_id, kind, created_at)
      SELECT ${fay.id}::uuid, id, 'mention', created_at FROM c`);
    const { nextCursor } = (await get(fay, "/api/messages")).body;
    const older = async () =>
      (await get(fay, `/api/messages?before=${encodeURIComponent(nextCursor)}`)).body.messages.map((m: Message) => m.body);
    expect(await older()).toEqual(["c21", "@fay on campus"]);
    await unfriend(ann, fay);
    expect(await older()).toEqual(["@fay on campus"]);
  });
});

describe("GET /api/messages/:messageId/thread for a rating", () => {
  // toEqual on the whole body: ann's private note, or a field for it, would fail the test.
  it("gives the rating and which comment it is about, without the private note, to the owner and to a friend", async () => {
    await request(app).put(`/api/ratings/${mealId}/note`).set(as(ann)).send({ note: "sat with my ex" });
    const question = await comment(fay, "Worth the line?");
    const answer = await comment(ann, "Yes!", question);
    const entry = {
      ratingId, mealId, serviceDate: "2026-11-03", hall: "Thorne", mealType: "Lunch", items: null,
      score: 4.5, ratedAt: expect.any(String), isFavorite: false, commentCount: 2,
    };
    for (const [viewer, highlightId] of [[ann, question], [fay, answer]] as const) {
      const res = await thread(viewer, (await inbox(viewer))[0].id);
      expect(res.status).toBe(200);
      expect(res.body).toEqual({ highlightId, rating: { owner: { id: ann.id, username: "ann", isMe: viewer === ann }, entry } });
    }
  });

  it("someone else's message is a 404, and looking doesn't mark it as read", async () => {
    await comment(fay, "hi");
    const [{ id }] = await inbox(ann);
    expect([(await thread(gus, id)).body, (await markRead(gus, id)).body]).toEqual([NOT_FOUND, NOT_FOUND]);
    await thread(ann, id);
    expect(await unread(ann)).toBe(1);
  });
});

describe("when access or the comment is gone", () => {
  it("after an unfriend the message can't be listed, counted, opened or marked", async () => {
    await comment(ann, "Yes!", await comment(fay, "Worth the line?"));
    const [{ id }] = await inbox(fay);
    await unfriend(ann, fay);
    expect([await inbox(fay), await unread(fay)]).toEqual([[], 0]);
    expect([(await thread(fay, id)).body, (await markRead(fay, id)).body]).toEqual([NOT_FOUND, NOT_FOUND]);
    expect(await kinds(ann)).toEqual([["comment", "Worth the line?"]]); // the owner keeps hers
  });

  it("messages that became hidden don't push visible ones off the first page, or out of the count", async () => {
    await comment(ann, "@fay hidden");
    await db.execute(sql`
      WITH c AS (
        INSERT INTO rating_comments (rating_id, author_id, body)
        SELECT ${ratingId}::uuid, ${ann.id}::uuid, 'c' || n FROM generate_series(1, 60) AS n RETURNING id)
      INSERT INTO notifications (recipient_id, rating_comment_id, kind) SELECT ${fay.id}::uuid, id, 'mention' FROM c`);
    await unfriend(ann, fay);
    await request(app).post("/api/comments").set(as(sam)).send({ hall: "Thorne", meal: "Lunch", body: "@fay visible" });
    // The visible one is the oldest, so a limit applied before the friendship check would cut it off.
    await db.execute(sql`UPDATE notifications SET created_at = created_at - interval '1 hour' WHERE comment_id IS NOT NULL`);
    expect(await kinds(fay)).toEqual([["mention", "@fay visible"]]);
    expect(await unread(fay)).toBe(1);
  });

  it("deleting the comment, or the whole rating, deletes the messages", async () => {
    const first = await comment(fay, "one");
    await comment(gus, "two");
    await request(app).delete(`/api/rating-comments/${first}`).set(as(fay));
    expect(await kinds(ann)).toEqual([["comment", "two"]]);
    await request(app).delete(`/api/ratings/${mealId}`).set(as(ann));
    expect(await stored()).toBe(0);
  });

  it("the database refuses a message about no comment at all, or about two", async () => {
    const onRating = await comment(ann, "mine");
    const campus = (await request(app).post("/api/comments").set(as(ann)).send({ hall: "Thorne", meal: "Lunch", body: "campus" })).body.id;
    for (const [a, b] of [[null, null], [campus, onRating]]) {
      const error = await db
        .execute(sql`INSERT INTO notifications (recipient_id, comment_id, rating_comment_id, kind) VALUES (${fay.id}::uuid, ${a}::uuid, ${b}::uuid, 'reply')`)
        .then(() => null, (e: { cause?: { constraint_name?: string } }) => e);
      expect(error?.cause?.constraint_name).toBe("notifications_one_comment");
    }
  });
});
