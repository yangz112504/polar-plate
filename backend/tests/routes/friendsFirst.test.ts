import { afterAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { createApp } from "../../src/app";
import { createFriendRepository } from "../../src/friends/friendRepository";
import { createUserRepository } from "../../src/users/userRepository";
import { createTestDb } from "../helpers/testDb";
import { resetDb } from "../helpers/resetDb";

// Step 11, slice 4: friends are marked in today's ratings and come first in the @ suggestions.
const { db, close } = createTestDb();
// Thursday 10:00 in New York, so Lunch is served.
const app = createApp({ db, secretKey: "test-secret", now: () => new Date("2026-11-12T15:00:00Z") });
const users = createUserRepository(db);
const friends = createFriendRepository(db);

let annId: string;
let annToken: string;
const asAnn = () => ({ Authorization: `Bearer ${annToken}` });

/** Adds a user straight through the repository (no slow password hashing) and returns their id. */
const addUser = async (username: string) =>
  (await users.createUser({ username, email: `${username}@example.com`, password: "not-a-real-hash" })).id;
/** Makes ann and someone friends: each asks the other. */
async function befriend(id: string): Promise<void> {
  await friends.request(annId, id);
  await friends.request(id, annId);
}

beforeEach(async () => {
  await resetDb(db);
  annToken = (await request(app).post("/api/users").send({ username: "ann", email: "ann@example.com", password: "pw-123456" })).body.token;
  annId = (await request(app).get("/api/users/me").set(asAnn())).body.user.id;
});
afterAll(() => close());

describe("GET /api/ratings/:hall/:meal/all marks friends", () => {
  /** Registers a user, rates today's Thorne Lunch as them, and returns their id and token. */
  async function rater(username: string, rating: number) {
    const token = (await request(app).post("/api/users").send({ username, email: `${username}@example.com`, password: "pw-123456" })).body.token;
    await request(app).post("/api/ratings").set("Authorization", `Bearer ${token}`).send({ hall: "Thorne", meal: "Lunch", rating });
    return { id: (await request(app).get("/api/users/me").set("Authorization", `Bearer ${token}`)).body.user.id as string, token };
  }
  /** Who is marked as a friend, as { username: isFriend }, seen with the given token. */
  async function marks(token: string): Promise<Record<string, boolean>> {
    const res = await request(app).get("/api/ratings/Thorne/Lunch/all").set("Authorization", `Bearer ${token}`);
    return Object.fromEntries(res.body.ratings.map((r: { user: { username: string }; isFriend: boolean }) => [r.user.username, r.isFriend]));
  }

  it("marks accepted friends only: not yourself, strangers or open requests in either direction", async () => {
    await request(app).post("/api/ratings").set(asAnn()).send({ hall: "Thorne", meal: "Lunch", rating: 3 });
    const [fay, , ivy, oli] = [await rater("fay", 2), await rater("sam", 5), await rater("ivy", 4), await rater("oli", 1)];
    await befriend(fay.id);
    await friends.request(ivy.id, annId);
    await friends.request(annId, oli.id);
    expect(await marks(annToken)).toEqual({ ann: false, fay: true, sam: false, ivy: false, oli: false });
    // Seen by fay, ann is the friend. This also covers both id orders of the stored pair.
    expect(await marks(fay.token)).toEqual({ ann: true, fay: false, sam: false, ivy: false, oli: false });
  });

  it("other people's friendships don't matter", async () => {
    const [bob, cat] = [await rater("bob", 4), await rater("cat", 4)];
    await friends.request(bob.id, cat.id);
    await friends.request(cat.id, bob.id);
    expect(await marks(annToken)).toEqual({ bob: false, cat: false });
  });
});

describe("GET /api/users/search puts friends first", () => {
  const search = async (q: string): Promise<string[]> =>
    (await request(app).get("/api/users/search").query({ q }).set(asAnn())).body.users.map((u: { username: string }) => u.username);

  it("friends A-Z, then everyone else A-Z", async () => {
    await addUser("bob1");
    await befriend(await addUser("bob4"));
    await addUser("bob2");
    await befriend(await addUser("bob3"));
    expect(await search("bob")).toEqual(["bob3", "bob4", "bob1", "bob2"]);
  });

  it("a friend is suggested even when five others come before them in the alphabet", async () => {
    for (const n of [1, 2, 3, 4, 5]) await addUser(`bob${n}`);
    await befriend(await addUser("bobby"));
    expect(await search("bob")).toEqual(["bobby", "bob1", "bob2", "bob3", "bob4"]);
  });

  it("open requests don't move anyone up", async () => {
    await addUser("bob1");
    await friends.request(annId, await addUser("bob2"));
    await friends.request(await addUser("bob3"), annId);
    expect(await search("bob")).toEqual(["bob1", "bob2", "bob3"]);
  });

  // Step 12, slice 4: the People tab shows a "Friend" tag.
  it("marks accepted friends only, not open requests in either direction", async () => {
    await befriend(await addUser("bob1"));
    await friends.request(annId, await addUser("bob2"));
    await friends.request(await addUser("bob3"), annId);
    await addUser("bob4");
    const res = await request(app).get("/api/users/search").query({ q: "bob" }).set(asAnn());
    expect(res.body.users.map((u: { username: string; isFriend: boolean }) => [u.username, u.isFriend])).toEqual([
      ["bob1", true], ["bob2", false], ["bob3", false], ["bob4", false],
    ]);
  });

  it("friends whose names don't match are not suggested", async () => {
    await befriend(await addUser("cat"));
    await addUser("bob1");
    expect(await search("bob")).toEqual(["bob1"]);
  });
});
