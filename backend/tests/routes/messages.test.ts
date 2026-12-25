import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import { sql } from "drizzle-orm";
import { createApp } from "../../src/app";
import { createTestDb } from "../helpers/testDb";
import { insertMeal } from "../helpers/insertMeal";
import { resetDb } from "../helpers/resetDb";

// Step 10, slice 2: a comment that replies to you or tags you puts a message in your inbox.
// Since Step 14, slice 5 messages no longer expire (SystemDesign.md #48).
const { db, close } = createTestDb();

// Fixed clock: Thursday 2026-11-12, 10:00 ET. `created_at` still comes from the real clock (later than this),
// so tests about age set it by hand.
const NOW = new Date("2026-11-12T15:00:00Z");
const DAY_MS = 24 * 60 * 60 * 1000;
const appAt = (now: Date) => createApp({ db, secretKey: "test-secret", now: () => now });
const app = appAt(NOW);

const meal = { hall: "Thorne", meal: "Lunch" };
const MISSING_ID = "00000000-0000-4000-8000-000000000000";
let alice: string;
let bob: string;
let cat: string;

/** A message as GET /api/messages returns it. */
type Message = {
  id: string; kind: "reply" | "mention"; createdAt: string; read: boolean; body: string;
  from: { id: string; username: string }; meal: { date: string; hall: string; meal: string };
};

/** Registers a user through the API and returns their JWT. */
async function register(username: string): Promise<string> {
  const res = await request(app).post("/api/users").send({ username, email: `${username}@example.com`, password: "pw-123456" });
  return res.body.token;
}
const get = (token: string, path: string, a = app) => request(a).get(path).set("Authorization", `Bearer ${token}`);
const post = (token: string, body: string, parentId?: string) =>
  request(app).post("/api/comments").set("Authorization", `Bearer ${token}`).send({ ...meal, body, parentId });
/** Posts a comment or reply and returns its id. */
const comment = async (token: string, body: string, parentId?: string): Promise<string> => (await post(token, body, parentId)).body.id;
const inbox = async (token: string, a = app): Promise<Message[]> => (await get(token, "/api/messages", a)).body.messages;
const unread = async (token: string): Promise<number> => (await get(token, "/api/messages/unread-count")).body.count;
const markRead = (token: string, id: string) => request(app).put(`/api/messages/${id}/read`).set("Authorization", `Bearer ${token}`);
const count = async (table: "comments" | "notifications") => (await db.execute(sql.raw(`SELECT count(*)::int AS n FROM ${table}`)))[0].n;
/** Makes every message `ms` old, measured from the app's fixed clock. */
const ageAll = (ms: number) => db.execute(sql`UPDATE notifications SET created_at = ${new Date(NOW.getTime() - ms).toISOString()}::timestamptz`);

/**
 * Gives bob `n` messages, "m1" (newest) to "m<n>", one second apart. Straight to the DB, to get past the rate limit.
 */
async function seedForBob(n: number): Promise<void> {
  const id = await comment(alice, "seed");
  await db.execute(sql`
    WITH c AS (
      INSERT INTO comments (user_id, meal_id, body, created_at)
      SELECT user_id, meal_id, 'm' || n, now() - (n || ' seconds')::interval
      FROM comments, generate_series(1, ${n}::int) AS n WHERE id = ${id}::uuid RETURNING id, created_at
    )
    INSERT INTO notifications (recipient_id, comment_id, kind, created_at)
    SELECT u.id, c.id, 'mention', c.created_at FROM c, users u WHERE u.username = 'bob'`);
}

beforeEach(async () => {
  await resetDb(db);
  [alice, bob, cat] = [await register("alice"), await register("bob"), await register("cat")];
});
afterEach(() => vi.restoreAllMocks());
afterAll(() => close());

describe("authentication on message routes", () => {
  it.each([
    ["get", "/api/messages"],
    ["get", "/api/messages/unread-count"],
    ["get", `/api/messages/${MISSING_ID}/thread`],
    ["put", `/api/messages/${MISSING_ID}/read`],
  ] as const)("%s %s returns 401 without a token and 403 with a bad one", async (method, path) => {
    expect((await request(app)[method](path)).status).toBe(401);
    expect((await request(app)[method](path).set("Authorization", "Bearer bad")).status).toBe(403);
  });
});

describe("who gets a message", () => {
  it("a reply notifies the top comment's author", async () => {
    const top = await comment(alice, "Great soup");
    await comment(bob, "Agreed", top);
    expect(await inbox(alice)).toEqual([
      {
        id: expect.any(String),
        kind: "reply",
        createdAt: expect.any(String),
        read: false,
        body: "Agreed",
        from: { id: expect.any(String), username: "bob" },
        meal: { date: "2026-11-12", hall: "Thorne", meal: "Lunch" },
        ratingOwner: null, // Step 14, slice 5: only set for a comment on a rating
      },
    ]);
    expect(await inbox(bob)).toEqual([]);
  });

  it("a tag notifies the tagged user, in a top comment or in a reply", async () => {
    const top = await comment(alice, "@bob try the soup");
    await comment(alice, "@cat you too", top);
    expect((await inbox(bob)).map((m) => [m.kind, m.body])).toEqual([["mention", "@bob try the soup"]]);
    expect((await inbox(cat)).map((m) => [m.kind, m.body])).toEqual([["mention", "@cat you too"]]);
  });

  it("answering bob's reply with his @name tells bob (mention) and the top comment's author (reply)", async () => {
    const top = await comment(alice, "Great soup");
    const reply = await comment(bob, "Too salty", top);
    await comment(cat, "@bob no way", reply);
    expect((await inbox(bob)).map((m) => [m.kind, m.body])).toEqual([["mention", "@bob no way"]]);
    expect((await inbox(alice)).map((m) => [m.kind, m.body])).toEqual([["reply", "@bob no way"], ["reply", "Too salty"]]);
  });

  it("replying to someone and tagging them (even twice) is one message, of kind reply", async () => {
    const top = await comment(alice, "Great soup");
    await comment(bob, "@alice agreed @alice", top);
    expect((await inbox(alice)).map((m) => m.kind)).toEqual(["reply"]);
  });

  it("you never get a message from yourself", async () => {
    const top = await comment(alice, "@alice note to self");
    await comment(alice, "me again", top);
    expect(await count("notifications")).toBe(0);
  });

  it("an unknown or differently-cased name tags nobody, and the comment is still posted", async () => {
    expect((await post(alice, "@nobody @BOB hi")).status).toBe(201);
    expect(await count("notifications")).toBe(0);
  });

  it("allows 5 different tags and rejects 6 with 400, storing nothing", async () => {
    expect((await post(alice, "@aaa @bbb @ccc @ddd @eee")).status).toBe(201);
    const res = await post(alice, "@bob @bbb @ccc @ddd @eee @fff");
    expect(res.status).toBe(400);
    expect(res.body.message).toMatch(/5/);
    expect(await count("comments")).toBe(1);
    expect(await count("notifications")).toBe(0);
  });

  it("saves the comment and its messages together or not at all (one transaction)", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {}); // the app logs the forced failure
    await db.execute(sql`ALTER TABLE notifications ADD CONSTRAINT test_always_fails CHECK (false) NOT VALID`);
    try {
      expect((await post(alice, "@bob hi")).status).toBe(500);
    } finally {
      await db.execute(sql`ALTER TABLE notifications DROP CONSTRAINT test_always_fails`);
    }
    expect(await count("comments")).toBe(0);
  });

  it("deleting the comment removes its message", async () => {
    const id = await comment(alice, "@bob hi");
    await request(app).delete(`/api/comments/${id}`).set("Authorization", `Bearer ${alice}`);
    expect(await inbox(bob)).toEqual([]);
    expect(await unread(bob)).toBe(0);
  });
});

describe("GET /api/messages", () => {
  it("lists only your own messages, newest first", async () => {
    await comment(alice, "@bob one");
    await comment(alice, "@cat not yours");
    await comment(alice, "@bob two");
    expect((await inbox(bob)).map((m) => m.body)).toEqual(["@bob two", "@bob one"]);
  });

  it("shows the sender's current name after they rename themselves", async () => {
    await comment(alice, "@bob hi");
    await request(app).patch("/api/users/me").set("Authorization", `Bearer ${alice}`).send({ username: "alice2" });
    expect((await inbox(bob))[0].from.username).toBe("alice2");
  });

  it("a message never expires: a year later it is still listed and counted, and can be opened and marked", async () => {
    await comment(alice, "@bob old");
    await ageAll(365 * DAY_MS);
    await comment(alice, "@bob new"); // posting must not clean up old ones either
    const messages = await inbox(bob);
    expect(messages.map((m) => m.body)).toEqual(["@bob new", "@bob old"]);
    expect(await unread(bob)).toBe(2);
    expect((await get(bob, `/api/messages/${messages[1].id}/thread`)).status).toBe(200);
    expect((await markRead(bob, messages[1].id)).status).toBe(200);
  });

  it("returns at most the 20 newest", async () => {
    await seedForBob(21);
    const messages = await inbox(bob);
    expect(messages).toHaveLength(20);
    expect(messages[0].body).toBe("m1");
    expect(messages[19].body).toBe("m20");
  });
});

// Nothing expires, so a long inbox is read in pages of 20. `nextCursor` marks where the next page starts
// (*keyset pagination*). It is opaque: clients only send it back as `before`.
describe("GET /api/messages?before= (older messages)", () => {
  type Page = { messages: Message[]; nextCursor: string | null };
  /** Loads one page: the newest messages, or those older than `before`. */
  const page = async (token: string, before?: string | null): Promise<Page> =>
    (await get(token, `/api/messages${before ? `?before=${encodeURIComponent(before)}` : ""}`)).body;
  const bodies = (p: Page) => p.messages.map((m) => m.body);

  it("the cursor gives the messages after the first 20; the last page has none", async () => {
    await seedForBob(22);
    const first = await page(bob);
    expect(first.nextCursor).toEqual(expect.any(String));
    const second = await page(bob, first.nextCursor);
    expect(bodies(second)).toEqual(["m21", "m22"]);
    expect(second.nextCursor).toBeNull();
  });

  it("exactly 20 messages, or none, is a single page", async () => {
    expect((await page(bob)).nextCursor).toBeNull();
    await seedForBob(20);
    expect((await page(bob)).nextCursor).toBeNull();
  });

  it("messages from the same moment are neither skipped nor repeated", async () => {
    await seedForBob(30);
    await ageAll(0); // all 30 now have exactly the same time
    const first = await page(bob);
    const second = await page(bob, first.nextCursor);
    expect(new Set([...bodies(first), ...bodies(second)]).size).toBe(30);
    expect(second.messages).toHaveLength(10);
  });

  it("a new message, or deleting the last one shown, doesn't shift the next page", async () => {
    await seedForBob(22);
    const { nextCursor } = await page(bob);
    await comment(alice, "@bob brand new");
    await db.execute(sql`DELETE FROM comments WHERE body = 'm20'`);
    expect(bodies(await page(bob, nextCursor))).toEqual(["m21", "m22"]);
  });

  it("someone else's cursor still shows only your own messages", async () => {
    await comment(alice, "@cat yours");
    await seedForBob(22);
    await ageAll(0);
    const { nextCursor } = await page(bob);
    expect((await page(cat, nextCursor)).messages.every((m) => m.body === "@cat yours")).toBe(true);
  });

  it("rejects a cursor it didn't make with 400", async () => {
    await seedForBob(21);
    const { nextCursor } = await page(bob);
    expect(nextCursor).toEqual(expect.any(String));
    for (const query of ["before=", "before=abc", "before=a&before=b", `before=${encodeURIComponent(`${nextCursor}x`)}`]) {
      expect((await get(bob, `/api/messages?${query}`)).status).toBe(400);
    }
  });
});

describe("PUT /api/messages/:id/read and the unread count", () => {
  it("counts unread messages; reading one lowers it, and reading it again changes nothing", async () => {
    await comment(alice, "@bob one");
    await comment(alice, "@bob two");
    expect(await unread(bob)).toBe(2);
    const newest = (await inbox(bob))[0];
    expect((await markRead(bob, newest.id)).status).toBe(200);
    expect((await markRead(bob, newest.id)).status).toBe(200);
    expect(await unread(bob)).toBe(1);
    expect((await inbox(bob)).map((m) => m.read)).toEqual([true, false]);
  });

  it("someone else's and a missing message get the same 404, and stay unread", async () => {
    await comment(alice, "@bob hi");
    const { id } = (await inbox(bob))[0];
    const missing = await markRead(cat, MISSING_ID);
    expect(missing.status).toBe(404);
    const notMine = await markRead(cat, id);
    expect([notMine.status, notMine.body]).toEqual([404, missing.body]);
    expect(await unread(bob)).toBe(1);
  });

  it("rejects an id that is not a UUID with 400", async () => {
    expect((await markRead(bob, "abc")).status).toBe(400);
  });
});

describe("GET /api/messages/:id/thread", () => {
  it("returns the whole thread, the meal, which comment the message is about, and canReply", async () => {
    const top = await comment(alice, "Great soup");
    const first = await comment(cat, "Agreed", top);
    const about = await comment(alice, "@bob come try it", top);
    const { id } = (await inbox(bob))[0];
    const res = await get(bob, `/api/messages/${id}/thread`);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({
      meal: { date: "2026-11-12", hall: "Thorne", meal: "Lunch" },
      canReply: true,
      highlightId: about,
      comment: { id: top, parentId: null, body: "Great soup", author: { username: "alice" }, isMine: false },
    });
    expect(res.body.comment.replies.map((r: { id: string }) => r.id)).toEqual([first, about]);
  });

  it("works when the message is about a top comment", async () => {
    const top = await comment(alice, "@bob try the soup");
    const { id } = (await inbox(bob))[0];
    const { body } = await get(bob, `/api/messages/${id}/thread`);
    expect(body).toMatchObject({ highlightId: top, comment: { id: top, replies: [] } });
  });

  it("the next day the thread is still readable, but canReply is false", async () => {
    await comment(alice, "@bob hi");
    const { id } = (await inbox(bob))[0];
    const res = await get(bob, `/api/messages/${id}/thread`, appAt(new Date(NOW.getTime() + DAY_MS)));
    expect(res.status).toBe(200);
    expect(res.body.canReply).toBe(false);
  });

  it("opening a thread does not mark it read by itself (a GET changes nothing)", async () => {
    await comment(alice, "@bob hi");
    await get(bob, `/api/messages/${(await inbox(bob))[0].id}/thread`);
    expect(await unread(bob)).toBe(1);
  });

  it("someone else's and a missing message get the same 404", async () => {
    await comment(alice, "@bob hi");
    const { id } = (await inbox(bob))[0];
    const missing = await get(cat, `/api/messages/${MISSING_ID}/thread`);
    const notMine = await get(cat, `/api/messages/${id}/thread`);
    expect(missing.status).toBe(404);
    expect([notMine.status, notMine.body]).toEqual([404, missing.body]);
  });

  it("rejects an id that is not a UUID with 400", async () => {
    expect((await get(bob, "/api/messages/abc/thread")).status).toBe(400);
  });
});

// From /code-review: long threads and full inboxes.
describe("limits don't hide what a message is about", () => {
  it("the thread includes the comment the message is about, even when 50 newer replies follow it", async () => {
    const top = await comment(alice, "top");
    const about = await comment(alice, "@bob look", top);
    await db.execute(sql`
      INSERT INTO comments (user_id, meal_id, parent_id, body, created_at)
      SELECT user_id, meal_id, parent_id, 'r' || n, created_at + (n || ' seconds')::interval
      FROM comments, generate_series(1, 50) AS n WHERE id = ${about}::uuid`);
    const { body } = await get(bob, `/api/messages/${(await inbox(bob))[0].id}/thread`);
    expect(body.comment.replies).toHaveLength(51);
    expect(body.comment.replies[0].id).toBe(about);
  });

  it("the unread count covers only the 50 newest messages, so opening those clears the badge", async () => {
    await seedForBob(51);
    expect(await unread(bob)).toBe(50);
    let path = "/api/messages";
    for (let page = 1; page <= 3; page++) { // 3 pages of 20 hold all 51
      const { messages, nextCursor } = (await get(bob, path)).body;
      for (const message of messages) await markRead(bob, message.id);
      path = `/api/messages?before=${encodeURIComponent(nextCursor)}`;
    }
    expect(await unread(bob)).toBe(0);
  });
});

describe("the thread's meal", () => {
  it("includes the saved menu, or null when none was saved", async () => {
    const menu = [{ category: "Main Course", items: ["Baked Ziti"] }];
    await insertMeal(db, "2026-11-12", "Thorne", "Lunch", menu);
    await comment(alice, "@bob hi");
    await request(app).post("/api/comments").set("Authorization", `Bearer ${alice}`).send({ hall: "Moulton", meal: "Lunch", body: "@bob here too" });
    const [moulton, thorne] = await inbox(bob);
    expect((await get(bob, `/api/messages/${thorne.id}/thread`)).body.meal.items).toEqual(menu);
    expect((await get(bob, `/api/messages/${moulton.id}/thread`)).body.meal.items).toBeNull();
  });
});
