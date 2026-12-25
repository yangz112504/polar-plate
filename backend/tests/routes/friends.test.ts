import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import request from "supertest";
import { createApp } from "../../src/app";
import { createUserRepository } from "../../src/users/userRepository";
import { createTestDb } from "../helpers/testDb";
import { resetDb } from "../helpers/resetDb";

// Step 11, slice 1: friend requests and friendships.
const { db, close } = createTestDb();
const app = createApp({ db, secretKey: "test-secret" });

type Person = { id: string; username: string; token: string };
const UNKNOWN_ID = "00000000-0000-4000-8000-000000000000";

/** Registers a user through the API and returns what a test needs to act as them. */
async function register(username: string): Promise<Person> {
  const res = await request(app).post("/api/users").send({ username, email: `${username}@example.com`, password: "pw-123456" });
  const me = await request(app).get("/api/users/me").set("Authorization", `Bearer ${res.body.token}`);
  return { id: me.body.user.id, username, token: res.body.token };
}

const as = (p: Person) => ({ Authorization: `Bearer ${p.token}` });
const add = (from: Person, toId: string) => request(app).put(`/api/friends/${toId}`).set(as(from));
const accept = (by: Person, fromId: string) => request(app).put(`/api/friends/${fromId}/accept`).set(as(by));
const remove = (by: Person, otherId: string) => request(app).delete(`/api/friends/${otherId}`).set(as(by));
const count = async (p: Person) => (await request(app).get("/api/friends/requests/count").set(as(p))).body.count;

/** The caller's three lists as usernames, so expectations stay short. */
async function lists(p: Person) {
  const res = await request(app).get("/api/friends").set(as(p));
  expect(res.status).toBe(200);
  const names = (rows: { username: string }[]) => rows.map((r) => r.username);
  return { friends: names(res.body.friends), incoming: names(res.body.incoming), outgoing: names(res.body.outgoing) };
}
const NOBODY = { friends: [], incoming: [], outgoing: [] };

let ann: Person, ben: Person, cat: Person;
beforeEach(async () => {
  await resetDb(db);
  [ann, ben, cat] = await Promise.all([register("ann"), register("ben"), register("cat")]);
});
afterAll(() => close());

describe("login and ids", () => {
  it("returns 401 on every route without a token", async () => {
    const responses = await Promise.all([
      request(app).get("/api/friends"),
      request(app).get("/api/friends/requests/count"),
      request(app).put(`/api/friends/${ben.id}`),
      request(app).put(`/api/friends/${ben.id}/accept`),
      request(app).delete(`/api/friends/${ben.id}`),
    ]);
    expect(responses.map((r) => r.status)).toEqual([401, 401, 401, 401, 401]);
  });

  it("returns 400 for an id that is not a uuid", async () => {
    for (const res of [await add(ann, "ben"), await accept(ann, "ben"), await remove(ann, "ben")]) {
      expect(res.status).toBe(400);
      expect(res.body.message).toBe("Invalid user id");
    }
  });

  it("returns 400 when adding yourself, also with the id in upper case", async () => {
    for (const id of [ann.id, ann.id.toUpperCase()]) {
      const res = await add(ann, id);
      expect(res.status).toBe(400);
      expect(res.body.message).toBe("You can't add yourself");
    }
  });

  it("returns 404 when adding a user who does not exist", async () => {
    const res = await add(ann, UNKNOWN_ID);
    expect(res.status).toBe(404);
    expect(res.body.message).toBe("User not found");
  });
});

describe("sending a request", () => {
  it("shows as outgoing for the sender, incoming for the receiver, and nothing for others", async () => {
    const res = await add(ann, ben.id);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ userId: ben.id, relation: "outgoing" });
    expect(await lists(ann)).toEqual({ ...NOBODY, outgoing: ["ben"] });
    expect(await lists(ben)).toEqual({ ...NOBODY, incoming: ["ann"] });
    expect(await lists(cat)).toEqual(NOBODY);
  });

  it("sending it twice changes nothing: it must not accept itself", async () => {
    await add(ann, ben.id);
    const again = await add(ann, ben.id);
    expect(again.status).toBe(200);
    expect(again.body.relation).toBe("outgoing");
    expect(await lists(ben)).toEqual({ ...NOBODY, incoming: ["ann"] });
  });

  it("adding someone who already asked you makes you friends", async () => {
    await add(ann, ben.id);
    expect((await add(ben, ann.id)).body).toEqual({ userId: ann.id, relation: "friends" });
    expect(await lists(ann)).toEqual({ ...NOBODY, friends: ["ben"] });
  });

  it("two requests crossing at the same moment give one friendship", async () => {
    // Several rounds, because a race does not show up every time.
    for (let round = 0; round < 10; round++) {
      const both = await Promise.all([add(ann, ben.id), add(ben, ann.id)]);
      expect(both.map((r) => r.status)).toEqual([200, 200]);
      expect(await lists(ann)).toEqual({ ...NOBODY, friends: ["ben"] });
      expect(await lists(ben)).toEqual({ ...NOBODY, friends: ["ann"] });
      await remove(ann, ben.id);
    }
  });

  it("adding a friend again keeps the friendship", async () => {
    await add(ann, ben.id);
    await accept(ben, ann.id);
    expect((await add(ann, ben.id)).body.relation).toBe("friends");
  });

  it("allows 20 requests an hour per user, then returns 429; accepting still works", async () => {
    await add(ben, ann.id);
    const users = createUserRepository(db);
    const targets = await Promise.all(
      Array.from({ length: 21 }, (_, i) => users.createUser({ username: `user${i}`, email: `u${i}@example.com`, password: "not-a-real-hash" })),
    );
    for (const t of targets.slice(0, 20)) expect((await add(ann, t.id)).status).toBe(200);
    expect((await add(ann, targets[20].id)).status).toBe(429);
    expect((await accept(ann, ben.id)).status).toBe(200);
    expect((await add(cat, ben.id)).status).toBe(200); // the limit is per user
  });
});

describe("accepting", () => {
  it("makes both people friends, whoever asked and whichever id is smaller", async () => {
    await add(ann, ben.id);
    const res = await accept(ben, ann.id);
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ userId: ann.id, relation: "friends" });
    // The other direction with the same two people, so both id orders are covered.
    await remove(ann, ben.id);
    await add(ben, ann.id);
    expect((await accept(ann, ben.id)).status).toBe(200);
    expect(await lists(ann)).toEqual({ ...NOBODY, friends: ["ben"] });
    expect(await lists(ben)).toEqual({ ...NOBODY, friends: ["ann"] });
  });

  it("returns 404 for your own request, and it stays pending", async () => {
    await add(ann, ben.id);
    const res = await accept(ann, ben.id);
    expect(res.status).toBe(404);
    expect(res.body.message).toBe("Friend request not found");
    expect(await lists(ann)).toEqual({ ...NOBODY, outgoing: ["ben"] });
  });

  it("returns 404 for a request that was cancelled, and does not create a new one", async () => {
    await add(ann, ben.id);
    await remove(ann, ben.id);
    const res = await accept(ben, ann.id);
    expect(res.status).toBe(404);
    expect(res.body.message).toBe("Friend request not found");
    expect(await lists(ben)).toEqual(NOBODY);
  });

  it("is fine to repeat (a double click)", async () => {
    await add(ann, ben.id);
    await accept(ben, ann.id);
    expect((await accept(ben, ann.id)).body).toEqual({ userId: ann.id, relation: "friends" });
  });
});

describe("removing", () => {
  it("cancels, declines and unfriends, for both people", async () => {
    await add(ann, ben.id);
    const cancelled = await remove(ann, ben.id);
    expect(cancelled.status).toBe(200);
    expect(cancelled.body).toEqual({ userId: ben.id, relation: "none" });
    expect(await lists(ben)).toEqual(NOBODY);

    await add(ann, ben.id);
    await remove(ben, ann.id); // decline
    expect(await lists(ann)).toEqual(NOBODY);

    await add(ann, ben.id);
    await accept(ben, ann.id);
    await remove(ben, ann.id); // unfriend, by the person who did not ask
    expect(await lists(ann)).toEqual(NOBODY);
  });

  it("is fine when there is nothing to remove", async () => {
    expect((await remove(ann, ben.id)).status).toBe(200);
  });

  it("never touches a friendship between two other people", async () => {
    await add(ann, ben.id);
    await accept(ben, ann.id);
    await remove(cat, ann.id);
    await remove(cat, ben.id);
    expect(await lists(ann)).toEqual({ ...NOBODY, friends: ["ben"] });
  });
});

// From /code-review: a button on an outdated page must not remove something else than it says.
describe("removing with ?expect= (what the button was about)", () => {
  const removeIf = (by: Person, otherId: string, expected: string) => remove(by, otherId).query({ expect: expected });

  it.each(["outgoing", "incoming"])("'%s' does not end a friendship that was accepted meanwhile", async (expected) => {
    await add(ann, ben.id);
    await accept(ben, ann.id);
    const res = await removeIf(ann, ben.id, expected);
    expect(res.status).toBe(409);
    expect(res.body).toEqual({ userId: ben.id, relation: "friends", message: "You are friends now, so nothing was removed." });
    expect(await lists(ann)).toEqual({ ...NOBODY, friends: ["ben"] });
  });

  it("cancels, declines and unfriends when it still matches", async () => {
    await add(ann, ben.id);
    expect((await removeIf(ann, ben.id, "outgoing")).body).toEqual({ userId: ben.id, relation: "none" });
    await add(ann, ben.id);
    expect((await removeIf(ben, ann.id, "incoming")).body.relation).toBe("none");
    await add(ann, ben.id);
    await accept(ben, ann.id);
    expect((await removeIf(ann, ben.id, "friends")).body.relation).toBe("none");
    expect(await lists(ann)).toEqual(NOBODY);
  });

  it("'friends' leaves a newer request alone and says how things stand", async () => {
    await add(ben, ann.id);
    const res = await removeIf(ann, ben.id, "friends");
    expect(res.status).toBe(409);
    expect(res.body.relation).toBe("incoming");
    expect(await lists(ann)).toEqual({ ...NOBODY, incoming: ["ben"] });
  });

  it("is fine when there is nothing left, and refuses an unknown value", async () => {
    expect((await removeIf(ann, ben.id, "outgoing")).body).toEqual({ userId: ben.id, relation: "none" });
    expect((await removeIf(ann, ben.id, "nonsense")).status).toBe(400);
  });
});

describe("lists and count", () => {
  it("lists friends alphabetically, ignoring case", async () => {
    const zed = await register("Zed");
    for (const other of [zed, cat, ben]) {
      await add(other, ann.id);
      await accept(ann, other.id);
    }
    expect((await lists(ann)).friends).toEqual(["ben", "cat", "Zed"]);
  });

  it("lists the newest requests first", async () => {
    await add(ben, ann.id);
    await add(cat, ann.id);
    expect((await lists(ann)).incoming).toEqual(["cat", "ben"]);
  });

  it("returns only id and username (never the email or password hash)", async () => {
    await add(ann, ben.id);
    await add(cat, ben.id);
    await accept(ben, cat.id);
    const res = await request(app).get("/api/friends").set(as(ben));
    expect(res.body).toEqual({
      friends: [{ id: cat.id, username: "cat" }],
      incoming: [{ id: ann.id, username: "ann" }],
      outgoing: [],
      asOf: expect.any(String), // when the lists were read (Step 13)
    });
  });

  it("counts only requests waiting for your answer", async () => {
    await add(ann, ben.id);
    await add(cat, ben.id);
    expect(await count(ben)).toBe(2);
    expect(await count(ann)).toBe(0); // sent, not received
    await accept(ben, ann.id);
    expect(await count(ben)).toBe(1);
  });
});

describe("database rules (hold even if the code has a bug)", () => {
  /** Tries to store one row as given and returns the name of the constraint that refused it (null if saved). */
  async function insert(low: string, high: string, by: string, status = "pending"): Promise<string | null> {
    try {
      await db.execute(sql`INSERT INTO friendships (user_low, user_high, requested_by, status)
                           VALUES (${low}::uuid, ${high}::uuid, ${by}::uuid, ${status})`);
      return null;
    } catch (error) {
      const cause = (error as { cause?: { constraint_name?: string; message?: string } }).cause;
      return cause?.constraint_name ?? cause?.message ?? String(error);
    }
  }

  it("refuses the wrong id order, yourself, an outside requester, a bad status and a second row", async () => {
    // Lowercase uuids sort the same way as text and in Postgres.
    const [low, high] = [ann.id, ben.id].sort();
    expect(await insert(high, low, low)).toBe("friendships_order");
    expect(await insert(low, low, low)).toBe("friendships_order");
    expect(await insert(low, high, cat.id)).toBe("friendships_requester");
    expect(await insert(low, high, low, "maybe")).toBe("friendships_status");
    expect(await insert(low, high, low)).toBeNull();
    expect(await insert(low, high, high)).toMatch(/pk$/);
  });
});
