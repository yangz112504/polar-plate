import { afterAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { createApp } from "../../src/app";
import { createTestDb } from "../helpers/testDb";
import { resetDb } from "../helpers/resetDb";
import { createUserRepository } from "../../src/users/userRepository";

// Step 10, slice 2: username autocomplete for @mentions.
const { db, close } = createTestDb();
const app = createApp({ db, secretKey: "test-secret" });
let token: string;

/** Adds users straight through the repository (no slow password hashing, no API). */
async function addUsers(...names: string[]): Promise<void> {
  const users = createUserRepository(db);
  for (const username of names) await users.createUser({ username, email: `${username}@example.com`, password: "not-a-real-hash" });
}
const search = (q: string) => request(app).get("/api/users/search").query({ q }).set("Authorization", `Bearer ${token}`);
const names = async (q: string): Promise<string[]> => (await search(q)).body.users.map((u: { username: string }) => u.username);

beforeEach(async () => {
  await resetDb(db);
  const res = await request(app).post("/api/users").send({ username: "alice", email: "alice@example.com", password: "pw-123456" });
  token = res.body.token;
});
afterAll(() => close());

describe("GET /api/users/search", () => {
  it("returns 401 without a token and 403 with a bad one", async () => {
    expect((await request(app).get("/api/users/search?q=bo")).status).toBe(401);
    expect((await request(app).get("/api/users/search?q=bo").set("Authorization", "Bearer bad")).status).toBe(403);
  });

  it("finds usernames that start with the text, alphabetically, not ones that merely contain it", async () => {
    await addUsers("bobby", "bob", "kabob");
    expect(await names("bo")).toEqual(["bob", "bobby"]);
  });

  it("ignores case but returns the name exactly as registered", async () => {
    await addUsers("Bobby");
    expect(await names("bO")).toEqual(["Bobby"]);
  });

  it("returns only id, username and the friend mark (never the email or the password hash)", async () => {
    await addUsers("bob");
    expect((await search("bob")).body).toEqual({ users: [{ id: expect.any(String), username: "bob", isFriend: false }] });
  });

  it("leaves out the caller", async () => {
    await addUsers("alicia");
    expect(await names("ali")).toEqual(["alicia"]);
  });

  it("returns at most 5", async () => {
    await addUsers("bob1", "bob2", "bob3", "bob4", "bob5", "bob6");
    expect(await names("bob")).toEqual(["bob1", "bob2", "bob3", "bob4", "bob5"]);
  });

  it("treats _ as a plain character (in SQL LIKE it would match anything)", async () => {
    await addUsers("a_b", "axb");
    expect(await names("a_")).toEqual(["a_b"]);
  });

  // From /code-review: tagging "john.smith" would be read as "@john" and notify the wrong person.
  it("leaves out older usernames that can't be tagged (dots, spaces, too long)", async () => {
    await addUsers("john", "john.smith", "john smith", `john${"x".repeat(20)}`);
    expect(await names("jo")).toEqual(["john"]);
  });

  // From /code-review: these accounts can't be tagged, but they can be added as friends.
  it("scope=people finds those older usernames too", async () => {
    await addUsers("john.smith", "john smith", `john${"x".repeat(26)}`);
    const people = async (q: string) =>
      (await search(q).query({ scope: "people" })).body.users?.map((u: { username: string }) => u.username).sort();
    expect(await people("john")).toEqual(["john smith", "john.smith", `john${"x".repeat(26)}`]);
    expect(await people("john.s")).toEqual(["john.smith"]);
    expect(await people(`john${"x".repeat(26)}`)).toHaveLength(1); // 30 characters
  });

  it.each([["1 character", "j"], ["31 characters", "j".repeat(31)], ["a null character", "jo\u0000"]])(
    "scope=people rejects %s with 400", async (_label, q) => {
      expect((await search(q).query({ scope: "people" })).status).toBe(400);
    });

  it("answers with an empty list when nobody matches", async () => {
    expect((await search("zz")).body).toEqual({ users: [] });
  });

  it.each([
    ["missing", "/api/users/search"],
    ["1 character", "/api/users/search?q=b"],
    ["21 characters", `/api/users/search?q=${"b".repeat(21)}`],
    ["a % wildcard", "/api/users/search?q=b%25%25"],
    ["repeated", "/api/users/search?q=bo&q=al"],
    ["an operator object", "/api/users/search?q[$ne]=bo"],
  ])("rejects a q that is %s with 400", async (_label, path) => {
    expect((await request(app).get(path).set("Authorization", `Bearer ${token}`)).status).toBe(400);
  });

  it("rate limits each user to 60 searches a minute", async () => {
    for (let i = 0; i < 60; i++) expect((await search("bo")).status).toBe(200);
    expect((await search("bo")).status).toBe(429);
  });
});
