import { afterAll, beforeEach, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import request from "supertest";
import { createApp } from "../../src/app";
import { createTestDb } from "../helpers/testDb";
import { resetDb } from "../helpers/resetDb";

// Step 11, slice 3: the optional bio (up to 160 characters).
const { db, close } = createTestDb();
const app = createApp({ db, secretKey: "test-secret" });
let token: string;

const setBio = (body: object) => request(app).put("/api/users/me/bio").set("Authorization", `Bearer ${token}`).send(body);
/** The bio as GET /api/users/me reports it (undefined if the field is missing). */
const savedBio = async () => (await request(app).get("/api/users/me").set("Authorization", `Bearer ${token}`)).body.user.bio;
const TOO_LONG = "Bio must be at most 160 characters";

beforeEach(async () => {
  await resetDb(db);
  token = (await request(app).post("/api/users").send({ username: "ann", email: "ann@example.com", password: "pw-123456" })).body.token;
});
afterAll(() => close());

describe("PUT /api/users/me/bio", () => {
  it("returns 401 without a token", async () => {
    expect((await request(app).put("/api/users/me/bio").send({ bio: "hi" })).status).toBe(401);
  });

  it("a new account has no bio", async () => {
    expect(await savedBio()).toBeNull();
  });

  it("saves the bio without surrounding spaces and returns it", async () => {
    const res = await setBio({ bio: "  Brunch loyalist.  " });
    expect(res.status).toBe(200);
    expect(res.body).toEqual({ bio: "Brunch loyalist." });
    expect(await savedBio()).toBe("Brunch loyalist.");
  });

  it("an empty or blank bio clears it", async () => {
    for (const blank of ["", "   "]) {
      await setBio({ bio: "something" });
      expect((await setBio({ bio: blank })).body).toEqual({ bio: null });
      expect(await savedBio()).toBeNull();
    }
  });

  it("accepts exactly 160 characters, counted after trimming, and refuses 161", async () => {
    expect((await setBio({ bio: ` ${"a".repeat(160)} ` })).status).toBe(200);
    const res = await setBio({ bio: "b".repeat(161) });
    expect(res.status).toBe(400);
    expect(res.body.message).toBe(TOO_LONG);
    expect(await savedBio()).toBe("a".repeat(160));
  });

  it("returns 400 for a missing or non-text bio, and for a NUL character (Postgres can't store one)", async () => {
    for (const body of [{}, { bio: null }, { bio: 5 }, { bio: { $ne: null } }, { bio: "a\u0000b" }]) {
      expect((await setBio(body)).status).toBe(400);
    }
    expect(await savedBio()).toBeNull();
  });

  it("stores markup as plain text, unchanged (the page never renders it as HTML)", async () => {
    await setBio({ bio: "<b>hi</b> & bye" });
    expect(await savedBio()).toBe("<b>hi</b> & bye");
  });

  it("the database itself refuses a bio over 160 characters or an empty one", async () => {
    for (const bad of ["c".repeat(161), ""]) {
      const error = await db.execute(sql`UPDATE users SET bio = ${bad}`).then(() => null, (e: { cause?: { constraint_name?: string } }) => e);
      expect(error?.cause?.constraint_name).toBe("users_bio_length");
    }
  });
});
