import { afterAll, afterEach, expect, it, vi } from "vitest";
import request from "supertest";
import { createApp } from "../../src/app";
import { createTestDb } from "../helpers/testDb";

// SystemDesign.md #62: a request the server can't read is the sender's mistake (4xx), not a crash (500).
const { db, close } = createTestDb();
const app = createApp({ db, secretKey: "test-secret" });
afterEach(() => vi.restoreAllMocks());
afterAll(() => close());

it("answers 400 to broken JSON, and keeps the text, which may hold a password, out of the logs", async () => {
  const log = vi.spyOn(console, "error").mockImplementation(() => {});
  const res = await request(app).post("/api/sessions").set("Content-Type", "application/json").send('{"username":"ann","password":"hunter2-secret"');
  expect(res.status).toBe(400);
  expect(res.body).toEqual({ message: "Invalid request" });
  expect(log).not.toHaveBeenCalled();
});

it("answers 413 to a body that is too large", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const res = await request(app).post("/api/sessions").send({ username: "ann", password: "x".repeat(200_000) });
  expect(res.status).toBe(413);
  expect(res.body).toEqual({ message: "Invalid request" });
});
