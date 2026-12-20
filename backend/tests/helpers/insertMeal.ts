import { sql } from "drizzle-orm";
import type { Db } from "../../src/db/client";
import type { MenuCategory } from "../../src/db/schema";

/**
 * Test fixture: inserts a meal row and returns its id. Without `items` the menu is null, like the row a
 * first rating leaves behind; with `items` it is a meal whose menu was saved. Plain SQL so tests don't
 * depend on the repository code they are checking.
 * @param items Optional saved menu for the meal.
 */
export async function insertMeal(
  db: Db,
  serviceDate: string,
  hall: string,
  mealType: string,
  items: MenuCategory[] | null = null,
): Promise<string> {
  const menu = items === null ? null : JSON.stringify(items);
  const rows = await db.execute<{ id: string }>(
    sql`INSERT INTO meals (service_date, hall, meal_type, items) VALUES (${serviceDate}::date, ${hall}, ${mealType}, ${menu}::jsonb) RETURNING id`,
  );
  return rows[0].id;
}
