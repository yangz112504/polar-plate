import { afterAll, beforeEach, describe, expect, it } from "vitest";
import request from "supertest";
import { createApp } from "../../src/app";
import { createTestDb } from "../helpers/testDb";
import { resetDb } from "../helpers/resetDb";

// Step 13: opening the Notifications page clears the number (SystemDesign.md #45). The page sends back the time
// its lists were loaded ("seen until", a watermark); only things newer than that count.
const { db, close } = createTestDb();
// Fixed so comments can be posted (Thursday 2026-11-12, 10:00 ET). `created_at` comes from the database's clock.
const app = createApp({ db, secretKey: "test-secret", now: () => new Date("2026-11-12T15:00:00Z") });

type Person = { id: string; token: string };
let ann: Person, ben: Person, cat: Person;
/** Ann's comment, which the others reply to. */
let annsComment: string;

const as = (p: Person) => ({ Authorization: `Bearer ${p.token}` });
/** Registers a user through the API and returns what a test needs to act as them. */
async function register(username: string): Promise<Person> {
  const res = await request(app).post("/api/users").send({ username, email: `${username}@example.com`, password: "pw-123456" });
  const me = await request(app).get("/api/users/me").set("Authorization", `Bearer ${res.body.token}`);
  return { id: me.body.user.id, token: res.body.token };
}
/** Posts a comment, or a reply when `parentId` is given, and returns its id. */
async function comment(by: Person, body: string, parentId?: string): Promise<string> {
  const res = await request(app).post("/api/comments").set(as(by)).send({ hall: "Thorne", meal: "Lunch", body, parentId });
  expect(res.status).toBeLessThan(300);
  return res.body.id;
}
const addFriend = (from: Person, to: Person) => request(app).put(`/api/friends/${to.id}`).set(as(from)).expect(200);
const getMessages = (p: Person) => request(app).get("/api/messages").set(as(p)).expect(200);
const getFriends = (p: Person) => request(app).get("/api/friends").set(as(p)).expect(200);
const sendSeen = (p: Person, body: object) => request(app).put("/api/notifications/seen").set(as(p)).send(body);

/** The two numbers that the badge adds up. */
async function counts(p: Person) {
  const [messages, requests] = await Promise.all([
    request(app).get("/api/messages/unread-count").set(as(p)),
    request(app).get("/api/friends/requests/count").set(as(p)),
  ]);
  return { messages: messages.body.count, requests: requests.body.count };
}
/** Loads both lists, like the page does. Returns the earlier of their two times. */
async function loadLists(p: Person): Promise<string> {
  const times = [(await getMessages(p)).body.asOf, (await getFriends(p)).body.asOf] as string[];
  times.forEach((t) => expect(Date.parse(t)).not.toBeNaN());
  return times[0]; // loaded first, so it is the earlier one
}
/** Opens the Notifications page: loads the lists, then reports them as seen. */
const openPage = async (p: Person) => expect((await sendSeen(p, { upTo: await loadLists(p) })).status).toBe(204);

beforeEach(async () => {
  await resetDb(db);
  [ann, ben, cat] = await Promise.all([register("ann"), register("ben"), register("cat")]);
  annsComment = await comment(ann, "Great soup");
  // Ann has one of each waiting.
  await comment(ben, "Agreed", annsComment);
  await addFriend(cat, ann);
  expect(await counts(ann)).toEqual({ messages: 1, requests: 1 });
});
afterAll(() => close());

describe("PUT /api/notifications/seen: input", () => {
  it("returns 401 without a token and 403 with a bad one", async () => {
    expect((await request(app).put("/api/notifications/seen")).status).toBe(401);
    expect((await request(app).put("/api/notifications/seen").set("Authorization", "Bearer bad")).status).toBe(403);
  });

  it.each([{}, { upTo: "yesterday" }, { upTo: 5 }, { upTo: null }])("returns 400 for %j and clears nothing", async (body) => {
    expect((await sendSeen(ann, body)).status).toBe(400);
    expect(await counts(ann)).toEqual({ messages: 1, requests: 1 });
  });
});

describe("opening Notifications", () => {
  it("clears both numbers; the request stays listed and the reply is listed as read", async () => {
    await openPage(ann);
    expect(await counts(ann)).toEqual({ messages: 0, requests: 0 });
    expect((await getFriends(ann)).body.incoming).toEqual([{ id: cat.id, username: "cat" }]);
    expect((await getMessages(ann)).body.messages.map((m: { body: string; read: boolean }) => [m.body, m.read])).toEqual([["Agreed", true]]);
  });

  it("only loading the lists clears nothing", async () => {
    await loadLists(ann);
    expect(await counts(ann)).toEqual({ messages: 1, requests: 1 });
  });

  it("counts a later reply and a later request again, and only the new reply is unread", async () => {
    await openPage(ann);
    await comment(cat, "Me too", annsComment);
    await addFriend(ben, ann);
    expect(await counts(ann)).toEqual({ messages: 1, requests: 1 });
    expect((await getMessages(ann)).body.messages.map((m: { body: string; read: boolean }) => [m.body, m.read])).toEqual([
      ["Me too", false],
      ["Agreed", true],
    ]);
  });

  // The race the watermark exists for: the user never saw these, so they must not be cleared.
  it("still counts what arrived after the lists were loaded but before 'seen' was sent", async () => {
    const upTo = await loadLists(ann);
    await comment(cat, "Me too", annsComment);
    await addFriend(ben, ann);
    expect((await sendSeen(ann, { upTo })).status).toBe(204);
    expect(await counts(ann)).toEqual({ messages: 1, requests: 1 });
  });

  it("leaves other users' numbers alone", async () => {
    await comment(ann, "@ben come along");
    await addFriend(cat, ben);
    expect(await counts(ben)).toEqual({ messages: 1, requests: 1 });
    await openPage(ann);
    expect(await counts(ben)).toEqual({ messages: 1, requests: 1 });
  });

  it("works for someone with nothing in either list", async () => {
    await openPage(cat);
    expect(await counts(cat)).toEqual({ messages: 0, requests: 0 });
  });
});

describe("the 'seen until' time", () => {
  it("never moves backwards, e.g. when a slow second tab reports an older time", async () => {
    await openPage(ann);
    expect((await sendSeen(ann, { upTo: "2020-01-01T00:00:00.000Z" })).status).toBe(204);
    expect(await counts(ann)).toEqual({ messages: 0, requests: 0 });
  });

  it("never moves into the future, which would silence everything until then", async () => {
    expect((await sendSeen(ann, { upTo: "2099-01-01T00:00:00.000Z" })).status).toBe(204);
    expect(await counts(ann)).toEqual({ messages: 0, requests: 0 });
    await comment(cat, "Me too", annsComment);
    await addFriend(ben, ann);
    expect(await counts(ann)).toEqual({ messages: 1, requests: 1 });
  });
});
