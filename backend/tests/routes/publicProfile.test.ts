import { afterAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { createApp } from "../../src/app";
import { createFavoriteRepository } from "../../src/favorites/favoriteRepository";
import { createRatingRepository } from "../../src/ratings/ratingRepository";
import { createTestDb } from "../helpers/testDb";
import { resetDb } from "../helpers/resetDb";

// Step 11, slice 3: the profile page's data, and above all who may see it (SystemDesign.md #42).
// ann owns the profile. fay is her friend, sam a stranger, ivy asked ann, and ann asked oli.
const { db, close } = createTestDb();
// Thursday 10:00 in New York, so the streak has a fixed "today".
const app = createApp({ db, secretKey: "test-secret", now: () => new Date("2026-11-12T15:00:00Z") });
const ratings = createRatingRepository(db);
const favorites = createFavoriteRepository(db);

type Person = { id: string; username: string; token: string };
const UNKNOWN_ID = "00000000-0000-4000-8000-000000000000";
const PRIVATE = { message: "Only friends can see this" };

/** Registers a user through the API and returns what a test needs to act as them. */
async function register(username: string): Promise<Person> {
  const res = await request(app).post("/api/users").send({ username, email: `${username}@example.com`, password: "pw-123456" });
  const me = await request(app).get("/api/users/me").set("Authorization", `Bearer ${res.body.token}`);
  return { id: me.body.user.id, username, token: res.body.token };
}
const as = (p: Person) => ({ Authorization: `Bearer ${p.token}` });
const get = (viewer: Person, id: string, part: string) => request(app).get(`/api/users/${id}/${part}`).set(as(viewer));
const ask = (from: Person, to: Person) => request(app).put(`/api/friends/${to.id}`).set(as(from));
/** Makes two people friends: each asks the other. */
async function befriend(a: Person, b: Person): Promise<void> {
  await ask(a, b);
  await ask(b, a);
}
/** Saves a rating on any day (the API only allows today) and returns the meal's id. */
const rate = async (p: Person, serviceDate: string, mealType: string, score: number) =>
  (await ratings.rateMeal({ userId: p.id, serviceDate, hall: "Thorne", mealType, score })).mealId;

let ann: Person, fay: Person, sam: Person, ivy: Person, oli: Person;
beforeEach(async () => {
  await resetDb(db);
  [ann, fay, sam, ivy, oli] = await Promise.all(["ann", "fay", "sam", "ivy", "oli"].map(register));
  await befriend(ann, fay);
  await ask(ivy, ann);
  await ask(ann, oli);
});
afterAll(() => close());

describe("login and ids", () => {
  it("returns 401 on every route without a token", async () => {
    for (const part of ["profile", "history", "friends"]) {
      expect((await request(app).get(`/api/users/${ann.id}/${part}`)).status).toBe(401);
    }
  });

  it("returns 400 for an id that is not a uuid", async () => {
    for (const part of ["profile", "history", "friends"]) {
      const res = await get(sam, "ann", part);
      expect(res.status).toBe(400);
      expect(res.body.message).toBe("Invalid user id");
    }
  });

  it("returns 404 for a user who does not exist", async () => {
    const res = await get(sam, UNKNOWN_ID, "profile");
    expect(res.status).toBe(404);
    expect(res.body.message).toBe("User not found");
  });

  it("/api/users/me/history and /api/users/me/streak still answer for the caller", async () => {
    await rate(ann, "2026-11-12", "Lunch", 4);
    expect((await get(ann, "me", "history")).body.total).toBe(1);
    expect((await get(ann, "me", "streak")).body.current).toBe(1);
  });
});

describe("GET /api/users/:userId/profile", () => {
  beforeEach(async () => {
    await request(app).put("/api/users/me/bio").set(as(ann)).send({ bio: "Brunch loyalist." });
    await rate(ann, "2026-11-11", "Lunch", 4);
    await rate(ann, "2026-11-12", "Lunch", 5);
  });
  const card = () => ({ user: { id: ann.id, username: "ann", bio: "Brunch loyalist." }, friendCount: 1, ratingCount: 2 });
  const streak = { current: 2, longest: 2, ratedToday: true };

  // toEqual on the whole body: any extra field (an email, say) fails the test.
  it("a stranger gets the public card only: no streak, and no email", async () => {
    const res = await get(sam, ann.id, "profile");
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ ...card(), relation: "none", streak: null });
  });

  it("an open request, in either direction, shows no more than a stranger sees", async () => {
    expect((await get(ivy, ann.id, "profile")).body).toEqual({ ...card(), relation: "outgoing", streak: null });
    expect((await get(oli, ann.id, "profile")).body).toEqual({ ...card(), relation: "incoming", streak: null });
  });

  it("a friend also gets the streak", async () => {
    expect((await get(fay, ann.id, "profile")).body).toEqual({ ...card(), relation: "friends", streak });
  });

  it("you see your own profile in full, also with the id in upper case", async () => {
    for (const id of [ann.id, ann.id.toUpperCase()]) {
      expect((await get(ann, id, "profile")).body).toEqual({ ...card(), relation: "self", streak });
    }
  });

  it("bio is null when there is none, and open requests don't count as friends", async () => {
    expect((await get(sam, ivy.id, "profile")).body).toEqual({
      user: { id: ivy.id, username: "ivy", bio: null }, friendCount: 0, ratingCount: 0, relation: "none", streak: null,
    });
  });

  // The count is public, like the friend count; the ratings behind it stay friends only.
  it("ratingCount is the owner's own total: not the viewer's, not one per meal", async () => {
    await rate(sam, "2026-11-12", "Lunch", 1); // same meal as ann, another person
    await rate(ann, "2026-11-12", "Lunch", 3); // ann changes her rating: still one rating
    expect((await get(sam, ann.id, "profile")).body.ratingCount).toBe(2);
    expect((await get(ann, sam.id, "profile")).body.ratingCount).toBe(1);
  });
});

describe("GET /api/users/:userId/history", () => {
  it("gives a friend the owner's ratings, favorites first, in the same shape as your own history but without the private note", async () => {
    const pinned = await rate(ann, "2026-11-10", "Dinner", 5);
    await rate(ann, "2026-11-12", "Lunch", 3);
    await favorites.add(ann.id, pinned);
    await rate(fay, "2026-11-12", "Lunch", 1); // the viewer's own rating must not leak in
    const res = await get(fay, ann.id, "history");
    expect(res.status).toBe(200);
    expect(res.body.entries.map((e: { score: number; isFavorite: boolean }) => [e.score, e.isFavorite])).toEqual([[5, true], [3, false]]);
    const own = (await get(ann, "me", "history")).body;
    // Step 14: your own history also has `note` on every entry. toStrictEqual, so not even an empty field is allowed here.
    expect(own.entries.every((e: object) => "note" in e)).toBe(true);
    const withoutNotes = own.entries.map(({ note: _note, ...rest }: { note: string | null }) => rest);
    expect(res.body).toStrictEqual({ entries: withoutNotes, total: own.total });
    expect((await get(ann, ann.id, "history")).body).toEqual(res.body);
  });

  it("supports the same sort, limit and offset, and refuses bad ones with 400", async () => {
    await rate(ann, "2026-11-10", "Lunch", 2);
    await rate(ann, "2026-11-11", "Lunch", 5);
    const page = await get(fay, ann.id, "history?sort=highest&limit=1&offset=1");
    expect(page.body.entries.map((e: { score: number }) => e.score)).toEqual([2]);
    expect(page.body.total).toBe(2);
    expect((await get(fay, ann.id, "history?limit=0")).status).toBe(400);
  });

  // 404 and not 403: the frontend logs the user out on every 403.
  it("returns 404 to strangers, to both sides of an open request, and for an unknown user", async () => {
    for (const viewer of [sam, ivy, oli]) {
      const res = await get(viewer, ann.id, "history");
      expect(res.status).toBe(404);
      expect(res.body).toEqual(PRIVATE);
    }
    const unknown = await get(sam, UNKNOWN_ID, "history");
    expect([unknown.status, unknown.body]).toEqual([404, PRIVATE]);
  });
});

describe("GET /api/users/:userId/friends", () => {
  it("gives a friend the accepted friends only, A-Z, with id and username only", async () => {
    await befriend(ann, sam);
    const res = await get(fay, ann.id, "friends");
    expect(res.status).toBe(200);
    // ivy (asked ann) and oli (asked by ann) are missing: open requests are nobody else's business.
    expect(res.body).toEqual({ friends: [{ id: fay.id, username: "fay" }, { id: sam.id, username: "sam" }] });
    expect((await get(ann, ann.id, "friends")).body).toEqual(res.body);
  });

  it("returns 404 to strangers and to both sides of an open request", async () => {
    for (const viewer of [sam, ivy, oli]) {
      const res = await get(viewer, ann.id, "friends");
      expect([res.status, res.body]).toEqual([404, PRIVATE]);
    }
  });

  it("a friend of a friend is still a stranger", async () => {
    await befriend(fay, sam);
    expect((await get(sam, ann.id, "friends")).body).toEqual(PRIVATE);
  });
});

describe("unfriending", () => {
  it("closes everything at once, in both directions", async () => {
    expect((await get(fay, ann.id, "history")).status).toBe(200);
    await request(app).delete(`/api/friends/${fay.id}`).set(as(ann));
    for (const [viewer, owner] of [[fay, ann], [ann, fay]]) {
      expect((await get(viewer, owner.id, "history")).body).toEqual(PRIVATE);
      expect((await get(viewer, owner.id, "friends")).body).toEqual(PRIVATE);
      expect((await get(viewer, owner.id, "profile")).body).toMatchObject({ relation: "none", streak: null, friendCount: 0 });
    }
  });
});
