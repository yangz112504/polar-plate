import { afterAll, describe, expect, it } from "vitest";
import { sql } from "drizzle-orm";
import { createTestDb } from "../helpers/testDb";

// Step 17: a query with a value in it should cost one trip to the database, not two (SystemDesign.md #52).
const { db, close } = createTestDb();
afterAll(() => close());

describe("queries with values", () => {
  // Postgres lists the queries it remembers per connection in pg_prepared_statements. The queries here run one after
  // another, so they share one connection. A remembered query doesn't have to be described again: that saves a trip.
  it("are remembered by Postgres and reused, whatever the value", async () => {
    for (const n of [1, 2, 3]) {
      expect((await db.execute<{ n: number }>(sql`SELECT ${n}::int AS n, 'step 17' AS marker`))[0].n).toBe(n);
    }
    const remembered = await db.execute<{ statement: string }>(
      sql`SELECT statement FROM pg_prepared_statements WHERE statement LIKE '%step 17%' AND statement NOT LIKE '%pg_prepared_statements%'`,
    );
    expect(remembered).toHaveLength(1);
  });
});
