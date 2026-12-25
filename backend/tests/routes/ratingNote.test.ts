import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import request from "supertest";
import { createApp } from "../../src/app";
import { createRatingRepository } from "../../src/ratings/ratingRepository";
import { createTestDb } from "../helpers/testDb";
import { resetDb } from "../helpers/resetDb";

// Step 14, slice 1: a private note on your own rating, up to 500 characters (SystemDesign.md #46).
// ann writes the notes; fay is her friend and must never see one.
const { db, close } = createTestDb();
// Thursday 10:00 in New York, so 2026-11-12 is "today" for the routes that only look at today's meals.
const app = createApp({ db, secretKey: "test-secret", now: () => new Date("2026-11-12T15:00:00Z") });
const ratings = createRatingRepository(db);

type Person = { id: string; token: string };
const NO_SUCH_MEAL = "00000000-0000-4000-8000-000000000000";
const SECRET_NOTE = "too salty, sat with my ex";

/** Registers a user through the API and returns what a test needs to act as them. */
async function register(username: string): Promise<Person> {
  const { token } = (await request(app).post("/api/users").send({ username, email: `${username}@example.com`, password: "pw-123456" })).body;
  const me = await request(app).get("/api/users/me").set("Authorization", `Bearer ${token}`);
  return { id: me.body.user.id, token };
}
const as = (p: Person) => ({ Authorization: `Bearer ${p.token}` });
const setNote = (p: Person, mealId: string, body: object) => request(app).put(`/api/ratings/${mealId}/note`).set(as(p)).send(body);
/** One page of the person's own history. */
const history = async (p: Person) => (await request(app).get("/api/users/me/history").set(as(p))).body.entries;
/** The note on the person's newest rating, as their own history reports it (undefined if the field is missing). */
const savedNote = async (p: Person) => (await history(p))[0].note;
/** Saves a rating on any day (the API only allows today) and returns the meal's id. */
const rate = async (p: Person, serviceDate: string, score: number) =>
  (await ratings.rateMeal({ userId: p.id, serviceDate, hall: "Thorne", mealType: "Lunch", score })).mealId;

let ann: Person, fay: Person, mealId: string;
beforeEach(async () => {
  await resetDb(db);
  [ann, fay] = await Promise.all(["ann", "fay"].map(register));
  mealId = await rate(ann, "2026-11-12", 4);
});
afterAll(() => close());

describe("PUT /api/ratings/:mealId/note", () => {
  it("returns 401 without a token", async () => {
    expect((await request(app).put(`/api/ratings/${mealId}/note`).send({ note: "hi" })).status).toBe(401);
  });

  it("a new rating has no note", async () => {
    expect(await savedNote(ann)).toBeNull();
  });

  it("saves the note without surrounding spaces, returns it, and your history shows it", async () => {
    const res = await setNote(ann, mealId, { note: "  Get the soup.\nSkip the fish.  " });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ mealId, note: "Get the soup.\nSkip the fish." });
    expect(await savedNote(ann)).toBe("Get the soup.\nSkip the fish.");
  });

  it("replaces the old note; an empty or blank one removes it", async () => {
    for (const blank of ["", "   "]) {
      await setNote(ann, mealId, { note: "first" });
      await setNote(ann, mealId, { note: "second" });
      expect(await savedNote(ann)).toBe("second");
      expect((await setNote(ann, mealId, { note: blank })).body).toEqual({ mealId, note: null });
      expect(await savedNote(ann)).toBeNull();
    }
  });

  it("works for a meal from an earlier day, and changes only that rating", async () => {
    const older = await rate(ann, "2026-11-03", 2);
    expect((await setNote(ann, older, { note: "last week" })).status).toBe(200);
    expect((await history(ann)).map((e: { note: string | null }) => e.note)).toEqual([null, "last week"]);
  });

  it("accepts exactly 500 characters, counted after trimming, and refuses 501", async () => {
    expect((await setNote(ann, mealId, { note: ` ${"a".repeat(500)} ` })).status).toBe(200);
    const res = await setNote(ann, mealId, { note: "b".repeat(501) });
    expect(res.status).toBe(400);
    expect(res.body.message).toBe("Note must be at most 500 characters");
    expect(await savedNote(ann)).toBe("a".repeat(500));
  });

  it("returns 400 for a missing or non-text note, and for a NUL character (Postgres can't store one)", async () => {
    for (const body of [{}, { note: null }, { note: 5 }, { note: { $ne: null } }, { note: "a\u0000b" }]) {
      expect((await setNote(ann, mealId, body)).status).toBe(400);
    }
    expect(await savedNote(ann)).toBeNull();
  });

  it("returns 400 for a meal id that is not a uuid", async () => {
    const res = await setNote(ann, "thorne", { note: "hi" });
    expect(res.status).toBe(400);
    expect(res.body.message).toBe("Invalid meal id");
  });

  it("returns 404 for a meal you haven't rated, even if someone else has, and leaves their note alone", async () => {
    await setNote(ann, mealId, { note: "mine" });
    for (const id of [mealId, NO_SUCH_MEAL]) {
      const res = await setNote(fay, id, { note: "hacked" });
      expect(res.status).toBe(404);
      expect(res.body.message).toBe("You have not rated this meal");
    }
    expect(await savedNote(ann)).toBe("mine");
  });

  // ratedAt breaks ties in the history's order, so writing a note must not make a rating look newer.
  it("does not change the score or the rating time", async () => {
    const [before] = await history(ann);
    await setNote(ann, mealId, { note: "hi" });
    expect((await history(ann))[0]).toEqual({ ...before, note: "hi" });
  });

  it("the database itself refuses a note over 500 characters or an empty one", async () => {
    for (const bad of ["c".repeat(501), ""]) {
      const error = await db.execute(sql`UPDATE ratings SET note = ${bad}`).then(() => null, (e: { cause?: { constraint_name?: string } }) => e);
      expect(error?.cause?.constraint_name).toBe("ratings_note_length");
    }
  });
});

describe("a note and its rating", () => {
  it("changing the score keeps the note", async () => {
    await setNote(ann, mealId, { note: "keep me" });
    await request(app).post("/api/ratings").set(as(ann)).send({ hall: "Thorne", meal: "Lunch", rating: 1.5 });
    expect((await history(ann))[0]).toMatchObject({ score: 1.5, note: "keep me" });
  });

  it("deleting the rating deletes the note: rating the meal again starts without one", async () => {
    await setNote(ann, mealId, { note: "gone" });
    await request(app).delete(`/api/ratings/${mealId}`).set(as(ann));
    await rate(ann, "2026-11-12", 5);
    expect(await savedNote(ann)).toBeNull();
  });
});

// The point of the slice: only GET /api/users/me/history may ever send a note.
describe("who can read a note", () => {
  it("nobody else, on any route that shows the rating, and not even you on your own profile", async () => {
    await request(app).put(`/api/friends/${fay.id}`).set(as(ann));
    await request(app).put(`/api/friends/${ann.id}`).set(as(fay));
    expect((await setNote(ann, mealId, { note: SECRET_NOTE })).status).toBe(200);

    for (const viewer of [fay, ann]) {
      for (const path of [`/api/users/${ann.id}/history`, `/api/users/${ann.id}/profile`, "/api/ratings/Thorne/Lunch/all"]) {
        const res = await request(app).get(path).set(as(viewer));
        expect(res.status).toBe(200);
        // The whole answer as text, so neither the note nor a field that says "there is one" can hide in it.
        expect(res.text).not.toContain(SECRET_NOTE);
        expect(res.text).not.toContain('"note"');
      }
    }
    expect(await savedNote(ann)).toBe(SECRET_NOTE);
  });
});
