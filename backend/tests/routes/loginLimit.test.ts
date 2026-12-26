import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import request from "supertest";
import type { Express } from "express";
import { createApp } from "../../src/app";
import { resetDb } from "../helpers/resetDb";
import { createTestDb } from "../helpers/testDb";

// SystemDesign.md #59: 10 wrong passwords an hour per account and address, and 100 an hour per address.
const { db, close } = createTestDb();
const alice = { username: "alice", email: "alice@example.com", password: "pw-alice-123" };
const bob = { username: "bob", email: "bob@example.com", password: "pw-bob-12345" };
const LOCKED = "Too many failed logins. Try again in an hour.";
let app: Express;

beforeEach(async () => {
  await resetDb(db);
  app = createApp({ db, secretKey: "test-secret" }); // a new app has fresh counters
  await request(app).post("/api/users").send(alice);
  await request(app).post("/api/users").send(bob);
});
afterEach(() => {
  vi.useRealTimers();
});
afterAll(() => close());

/** Tries to log in from an address. */
const login = (body: object, ip = "203.0.113.1") => request(app).post("/api/sessions").set("X-Forwarded-For", ip).send(body);
/** Fails to log in `times` times, checking that each one was a normal "wrong password" answer. */
async function failLogin(times: number, body: object = { username: "alice", password: "wrong" }) {
  for (let i = 0; i < times; i++) expect((await login(body)).status).toBe(401);
}

describe("login limit per account and address", () => {
  it("refuses the 11th try after 10 wrong passwords, even with the right one", async () => {
    await failLogin(10);
    const res = await login(alice);
    expect(res.status).toBe(429);
    expect(res.body).toEqual({ message: LOCKED });
  });

  it("doesn't count correct logins", async () => {
    await failLogin(9);
    for (let i = 0; i < 3; i++) expect((await login(alice)).status).toBe(200);
    await failLogin(1);
    expect((await login(alice)).status).toBe(429);
  });

  it("doesn't lock the account for another address, so a stranger can't lock you out", async () => {
    await failLogin(10);
    expect((await login(alice, "203.0.113.2")).status).toBe(200);
  });

  // The host's router adds the real address at the end; anything before it was written by the sender.
  it("can't be dodged by sending a made-up address along", async () => {
    for (let i = 0; i < 10; i++) await login({ username: "alice", password: "wrong" }, `198.51.100.${i}, 203.0.113.1`);
    expect((await login(alice, "198.51.100.99, 203.0.113.1")).status).toBe(429);
  });

  it("doesn't lock other accounts on the same address, such as a dorm's wifi", async () => {
    await failLogin(10);
    expect((await login(bob)).status).toBe(200);
  });

  it("counts an email as the same account whatever its letter case", async () => {
    await failLogin(5, { email: "alice@example.com", password: "wrong" });
    await failLogin(5, { email: "ALICE@example.com", password: "wrong" });
    expect((await login({ email: "Alice@Example.com", password: alice.password })).status).toBe(429);
  });

  it("opens again after an hour", async () => {
    await failLogin(10);
    vi.useFakeTimers({ toFake: ["Date"], now: Date.now() + 61 * 60_000 });
    expect((await login(alice)).status).toBe(200);
  });

  it("doesn't count incomplete requests", async () => {
    for (let i = 0; i < 11; i++) expect((await login({ username: "alice" })).status).toBe(400);
    expect((await login(alice)).status).toBe(200);
  });
});

describe("login limit per address", () => {
  it("refuses an address after 100 failed logins, whatever the account, but not other addresses", async () => {
    for (let i = 0; i < 100; i++) await failLogin(1, { username: `nobody${i}`, password: "wrong" });
    const res = await login(alice);
    expect(res.status).toBe(429);
    expect(res.body).toEqual({ message: LOCKED });
    expect((await login(alice, "203.0.113.2")).status).toBe(200);
  });
});
