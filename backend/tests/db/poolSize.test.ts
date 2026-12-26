import { sql } from "drizzle-orm";
import { afterAll, expect, it } from "vitest";
import { createTestDb } from "../helpers/testDb";

// SystemDesign.md #62: Supabase's session pooler allows few connections in total, shared by the live server, a new
// release starting beside it, and a laptop.
const { db, close } = createTestDb();
afterAll(() => close());

it("uses at most 5 database connections, however many queries run at once", async () => {
  const rows = await Promise.all(
    Array.from({ length: 30 }, () => db.execute<{ pid: number }>(sql`SELECT pg_backend_pid() AS pid, pg_sleep(0.02)`)),
  );
  expect(new Set(rows.map((r) => r[0].pid)).size).toBeLessThanOrEqual(5);
});
