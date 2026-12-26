import { afterAll, beforeEach, describe, expect, it } from "vitest";
import jwt from "jsonwebtoken";
import request from "supertest";
import { createApp } from "../../src/app";
import { resetDb } from "../helpers/resetDb";
import { createTestDb } from "../helpers/testDb";

// SystemDesign.md #60: a login lasts 180 days and is renewed, at most once a day, while the app is used.
const SECRET = "test-secret";
const DAY_S = 24 * 60 * 60;
const { db, close } = createTestDb();
const app = createApp({ db, secretKey: SECRET });
const alice = { username: "alice", email: "alice@example.com", password: "pw-alice-123" };
type Claims = { userId: string; username: string; tokenVersion: number; iat: number; exp: number };
let claims: Claims;

beforeEach(async () => {
  await resetDb(db);
  const res = await request(app).post("/api/users").send(alice);
  claims = jwt.verify(res.body.token, SECRET) as Claims;
});
afterAll(() => close());

const nowS = () => Math.floor(Date.now() / 1000);
/** Alice's token as if it had been issued `ageS` seconds ago; `over` replaces claims. */
const tokenAged = (ageS: number, over: Partial<Claims> = {}) => {
  const iat = nowS() - ageS;
  return jwt.sign({ ...claims, iat, exp: iat + 180 * DAY_S, ...over }, SECRET);
};
const me = (token: string) => request(app).get("/api/users/me").set("Authorization", `Bearer ${token}`);

describe("login lifetime", () => {
  it("is 180 days", () => {
    expect(claims.exp - claims.iat).toBe(180 * DAY_S);
  });

  it("renews a token older than a day: the answer carries a new one, good for another 180 days", async () => {
    const res = await me(tokenAged(2 * DAY_S));
    expect(res.status).toBe(200);
    const renewed = res.headers["x-renewed-token"];
    const fresh = jwt.verify(renewed, SECRET) as Claims;
    expect(fresh).toMatchObject({ userId: claims.userId, username: "alice", tokenVersion: 0 });
    expect(fresh.exp).toBeGreaterThanOrEqual(nowS() + 180 * DAY_S - 60);
    expect((await me(renewed)).status).toBe(200);
  });

  it("leaves a token younger than a day alone", async () => {
    const res = await me(tokenAged(DAY_S / 2));
    expect(res.status).toBe(200);
    expect(res.headers).not.toHaveProperty("x-renewed-token");
  });

  it("never renews an expired token", async () => {
    const res = await me(tokenAged(181 * DAY_S));
    expect(res.status).toBe(403);
    expect(res.headers).not.toHaveProperty("x-renewed-token");
  });

  it("never renews a token revoked by a password change", async () => {
    const res = await me(tokenAged(2 * DAY_S, { tokenVersion: 5 }));
    expect(res.status).toBe(403);
    expect(res.headers).not.toHaveProperty("x-renewed-token");
  });

  // Without this, a browser may keep one user's answer, token included, and give it to the next user (#60).
  it("tells the browser not to keep answers of protected routes, renewed or not, refused or not", async () => {
    const answers = [await me(tokenAged(2 * DAY_S)), await me(tokenAged(0)), await me("not-a-token"), await request(app).get("/api/users/me")];
    expect(answers.map((r) => r.status)).toEqual([200, 200, 403, 401]);
    expect(answers.map((r) => r.headers["cache-control"])).toEqual(Array(4).fill("no-store"));
  });

  it("lets the website read the header, which browsers hide between two sites by default", async () => {
    const res = await me(tokenAged(2 * DAY_S)).set("Origin", "http://localhost:3000");
    expect(res.headers["access-control-expose-headers"]).toMatch(/x-renewed-token/i);
  });
});
