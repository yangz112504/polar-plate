import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import { sql } from "drizzle-orm";
import { createApp } from "../../src/app";
import { createCommentRepository } from "../../src/comments/commentRepository";
import { createTestDb } from "../helpers/testDb";
import { resetDb } from "../helpers/resetDb";

// Step 14, item 6: every campus comment says which real people it tags (`mentions`), so the browser can link each
// tag to that person's profile. An @ with any other name is not in the list and stays plain text.
const { db, close } = createTestDb();
const app = createApp({ db, secretKey: "test-secret", now: () => new Date("2026-11-12T15:00:00Z") });

type Person = { id: string; username: string; token: string };
type ApiComment = { id: string; mentions: { id: string; username: string }[]; replies: ApiComment[] };

/** Registers a user through the API and returns what a test needs to act as them. */
async function register(username: string): Promise<Person> {
  const { token } = (await request(app).post("/api/users").send({ username, email: `${username}@example.com`, password: "pw-123456" })).body;
  const me = await request(app).get("/api/users/me").set("Authorization", `Bearer ${token}`);
  return { id: me.body.user.id, username, token };
}
const get = async (p: Person, path: string) => (await request(app).get(path).set("Authorization", `Bearer ${p.token}`)).body;
/** Posts on Thorne Lunch and returns the server's answer. */
async function post(p: Person, body: string, parentId?: string): Promise<ApiComment> {
  const res = await request(app).post("/api/comments").set("Authorization", `Bearer ${p.token}`).send({ hall: "Thorne", meal: "Lunch", body, parentId });
  expect(res.status).toBe(201);
  return res.body;
}
const list = async (p: Person): Promise<ApiComment[]> => (await get(p, "/api/comments/Thorne/Lunch")).comments;
/** A person as `mentions` lists them. */
const tag = ({ id, username }: Person) => ({ id, username });

let ann: Person, bob: Person, cat: Person;
beforeEach(async () => {
  await resetDb(db);
  [ann, bob, cat] = await Promise.all(["ann", "bob", "cat"].map(register));
});
afterEach(() => vi.restoreAllMocks());
afterAll(() => close());

describe("mentions on a campus comment", () => {
  it("lists the tagged people, in the answer to posting and in the list, for replies too", async () => {
    const top = await post(ann, "@cat and @bob, try the soup");
    expect(top.mentions).toEqual([tag(cat), tag(bob)]); // in order of appearance
    const reply = await post(bob, "@ann no", top.id);
    expect(reply.mentions).toEqual([tag(ann)]);
    const [listed] = await list(cat);
    expect(listed.mentions).toEqual([tag(cat), tag(bob)]);
    expect(listed.replies[0].mentions).toEqual([tag(ann)]);
  });

  it("also in the conversation a notification opens", async () => {
    await post(ann, "@bob try the soup");
    const [{ id }] = (await get(bob, "/api/messages")).messages;
    expect((await get(bob, `/api/messages/${id}/thread`)).comment.mentions).toEqual([tag(bob)]);
  });

  it("lists someone tagged twice once, and yourself if you tag yourself", async () => {
    expect((await post(ann, "@bob @ann @bob")).mentions).toEqual([tag(bob), tag(ann)]);
  });

  it.each([
    ["no tag", "Great soup"],
    ["a name nobody has", "@nobody hi"],
    ["a different case", "@Bob hi"],
    ["an email address", "mail me@bob or x@bob.com"],
    ["a name that only starts like a real one", "@bobby hi"],
    ["a name that is too long", `@${"b".repeat(21)} hi`],
  ])("is empty for %s", async (_what, body) => {
    expect((await post(ann, body)).mentions).toEqual([]);
    expect((await list(ann))[0].mentions).toEqual([]);
  });

  it("follows a rename: the old name is no longer a tag", async () => {
    await post(ann, "@bob hi");
    await request(app).patch("/api/users/me").set("Authorization", `Bearer ${bob.token}`).send({ username: "bob2" });
    expect((await list(ann))[0].mentions).toEqual([]);
  });

  it("costs no extra trip to the database", async () => {
    await post(ann, "@bob hi");
    const [{ id }] = await db.execute<{ id: string }>(sql`SELECT id FROM meals`);
    const execute = vi.spyOn(db, "execute");
    expect((await createCommentRepository(db).listForMeal(id, ann.id))[0].mentions).toEqual([tag(bob)]);
    expect(execute).toHaveBeenCalledTimes(1);
  });
});
