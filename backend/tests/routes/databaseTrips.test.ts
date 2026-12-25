import express, { type RequestHandler } from "express";
import { drizzle } from "drizzle-orm/postgres-js";
import postgres from "postgres";
import request from "supertest";
import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { createApp } from "../../src/app";
import * as schema from "../../src/db/schema";
import type { FriendRepository, Relation } from "../../src/friends/friendRepository";
import type { RatingRepository } from "../../src/ratings/ratingRepository";
import { createProfileRoutes } from "../../src/routes/profileRoutes";
import type { UserRepository } from "../../src/users/userRepository";
import { resetDb } from "../helpers/resetDb";
import { TEST_DATABASE_URL } from "../helpers/testDb";

// Step 17: pages load faster when database queries don't wait for each other (SystemDesign.md #52).
const NOW = () => new Date("2026-11-12T15:00:00Z"); // Thursday 10:00 in New York

describe("the dashboard's routes: the login check plus ONE query", () => {
  // Drizzle reports every query it sends to this logger, so the test can count them.
  const queries: string[] = [];
  const client = postgres(TEST_DATABASE_URL);
  const db = drizzle(client, { schema, logger: { logQuery: (query) => void queries.push(query) } });
  const app = createApp({ db, secretKey: "test-secret", now: NOW });
  let auth: { Authorization: string };

  beforeEach(async () => {
    await resetDb(db);
    const res = await request(app).post("/api/users").send({ username: "ann", email: "ann@example.com", password: "pw-123456" });
    auth = { Authorization: `Bearer ${res.body.token}` };
  });
  afterAll(() => client.end());

  it.each([
    ["the average", "/api/ratings/Thorne/Lunch", { avgRating: "4.00", totalRatings: 1 }],
    ["your own rating", "/api/ratings/user?hall=Thorne&meal=Lunch", { userRating: 4 }],
    ["everyone's ratings", "/api/ratings/Thorne/Lunch/all", { ratings: [{ rating: 4, isMine: true }] }],
    ["the comments", "/api/comments/Thorne/Lunch", { comments: [{ body: "Great soup" }] }],
  ])("%s", async (_what, path, answer) => {
    const meal = { hall: "Thorne", meal: "Lunch" };
    await request(app).post("/api/ratings").set(auth).send({ ...meal, rating: 4 });
    await request(app).post("/api/comments").set(auth).send({ ...meal, body: "Great soup" });
    queries.length = 0;
    const res = await request(app).get(path).set(auth);
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject(answer);
    expect(queries).toHaveLength(2);
  });
});

describe("comments on a friend's rating: how often the route waits for the database", () => {
  // Counts waits, not queries: queries sent together are one wait. An answer needs the network, so `setImmediate`
  // always runs before it arrives. A query sent before that belongs to the same wait.
  let waits = 0;
  let sameWait = false;
  const logQuery = () => {
    if (sameWait) return;
    waits++;
    sameWait = true;
    setImmediate(() => (sameWait = false));
  };
  const client = postgres(TEST_DATABASE_URL);
  const db = drizzle(client, { schema, logger: { logQuery } });
  const app = createApp({ db, secretKey: "test-secret", now: NOW });
  type Auth = { Authorization: string };
  let ann: Auth, fay: Auth, sam: Auth;
  let ratingId: string;

  // ann owns the rating, fay is her friend, sam a stranger.
  beforeEach(async () => {
    await resetDb(db);
    const register = async (username: string) => {
      const { token } = (await request(app).post("/api/users").send({ username, email: `${username}@example.com`, password: "pw-123456" })).body;
      const auth = { Authorization: `Bearer ${token}` };
      return { auth, id: (await request(app).get("/api/users/me").set(auth)).body.user.id as string };
    };
    const [a, f, s] = await Promise.all(["ann", "fay", "sam"].map(register));
    [ann, fay, sam] = [a.auth, f.auth, s.auth];
    await request(app).put(`/api/friends/${f.id}`).set(ann);
    await request(app).put(`/api/friends/${a.id}`).set(fay);
    await request(app).post("/api/ratings").set(ann).send({ hall: "Thorne", meal: "Lunch", rating: 4 });
    ratingId = (await request(app).get("/api/users/me/history").set(ann)).body.entries[0].ratingId;
    await request(app).post("/api/rating-comments").set(ann).send({ ratingId, body: "Try the soup" });
    waits = 0;
  });
  afterAll(() => client.end());

  it("opening them: the login check, then everything else together", async () => {
    const res = await request(app).get(`/api/rating-comments/${ratingId}`).set(fay);
    expect(res.status).toBe(200);
    expect(res.body.comments).toMatchObject([{ body: "Try the soup", author: { username: "ann" }, canDelete: false }]);
    expect(res.body.people).toMatchObject([{ username: "ann", isMe: false }, { username: "fay", isMe: true }]);
    expect(waits).toBe(2);
  });

  // Saving can't start before the check is done, so this is one more.
  it("posting one: the login check, the friendship check, then saving", async () => {
    const res = await request(app).post("/api/rating-comments").set(fay).send({ ratingId, body: "I will" });
    expect([res.status, res.body.body]).toEqual([201, "I will"]);
    expect(waits).toBe(3);
  });

  it("a stranger still gets no comments and no names, and can't post", async () => {
    const read = await request(app).get(`/api/rating-comments/${ratingId}`).set(sam);
    expect([read.status, read.body]).toEqual([404, { message: "Only friends can see this" }]);
    const write = await request(app).post("/api/rating-comments").set(sam).send({ ratingId, body: "hi" });
    expect([write.status, write.body]).toEqual([404, { message: "Only friends can see this" }]);
    expect((await request(app).get(`/api/rating-comments/${ratingId}`).set(ann)).body.comments).toHaveLength(1);
  });
});

describe("a friend's profile: private data is looked up next to the friendship check", () => {
  const ANN = "00000000-0000-4000-8000-00000000000a";
  const FAY = "00000000-0000-4000-8000-00000000000f";
  const user = { id: ANN, username: "ann", bio: null };
  const PRIVATE_PAGE = { entries: [], total: 7 };
  const FRIENDS = [{ id: FAY, username: "fay" }];

  /**
   * An app with fake repositories, viewed by fay. The friendship check only answers once `privateLookup` has
   * started, so a route that waits for the check before looking up the data gets stuck and the test fails.
   */
  function appWith(relation: Relation, privateLookup: "listUserHistory" | "listRatedDays" | "listFor") {
    let started = () => {};
    const lookupStarted = new Promise<void>((resolve) => (started = resolve));
    const lookup = <T,>(name: string, value: T) => async () => {
      if (name === privateLookup) started();
      return value;
    };
    const requireAuth: RequestHandler = (req, _res, next) => {
      Object.assign(req, { user: { userId: FAY } });
      next();
    };
    // Only what these routes use, hence the casts.
    const friends = {
      friendCount: async () => 1,
      listFor: lookup("listFor", { friends: FRIENDS, incoming: [], outgoing: [], asOf: "" }),
      relationTo: async () => {
        await lookupStarted;
        return relation;
      },
    } as unknown as FriendRepository;
    const ratings = {
      countUserRatings: async () => 7,
      listRatedDays: lookup("listRatedDays", ["2026-11-12"]),
      listUserHistory: lookup("listUserHistory", PRIVATE_PAGE),
    } as unknown as RatingRepository;
    const users = { findSessionUserById: async () => user } as unknown as UserRepository;
    return express().use(createProfileRoutes({ users, friends, ratings, requireAuth, now: NOW }));
  }
  /** Fails with a clear message instead of hanging when the route is stuck. */
  const get = (app: express.Express, part: string) =>
    request(app).get(`/api/users/${ANN}/${part}`).timeout(1000);

  it("the history", async () => {
    const res = await get(appWith("friends", "listUserHistory"), "history");
    expect([res.status, res.body]).toEqual([200, PRIVATE_PAGE]);
  });

  it("the streak", async () => {
    const res = await get(appWith("friends", "listRatedDays"), "profile");
    expect(res.body).toMatchObject({ relation: "friends", streak: { current: 1 } });
  });

  it("the friends list (the pop-up)", async () => {
    const res = await get(appWith("friends", "listFor"), "friends");
    expect([res.status, res.body]).toEqual([200, { friends: FRIENDS }]);
  });

  // The server now has the data in hand before it knows the answer, so this is the rule that must not break.
  it.each(["none", "outgoing", "incoming"] as const)("is never sent when the relation is '%s'", async (relation) => {
    const history = await get(appWith(relation, "listUserHistory"), "history");
    expect([history.status, history.body]).toEqual([404, { message: "Only friends can see this" }]);
    const friendsList = await get(appWith(relation, "listFor"), "friends");
    expect([friendsList.status, friendsList.body]).toEqual([404, { message: "Only friends can see this" }]);
    const profile = await get(appWith(relation, "listRatedDays"), "profile");
    expect(profile.body).toMatchObject({ relation, streak: null });
  });
});
