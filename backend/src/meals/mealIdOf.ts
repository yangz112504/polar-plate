import { and, eq, sql, type SQL } from "drizzle-orm";
import { meals } from "../db/schema";

/** Names a meal in a query: its id, or a subquery that finds the id (see `mealIdOf`). */
export type MealRef = string | SQL<string>;

/**
 * Builds a subquery that finds a meal's id by day, hall and meal. Used in place of an id inside another query, so
 * looking the meal up costs no extra trip to the database (SystemDesign.md #52). It never creates a meal: if there
 * is none, the subquery is NULL, which equals nothing, so the outer query finds no rows.
 * @param serviceDate 'YYYY-MM-DD' (from dayKey()).
 * @param hall The dining hall's name.
 * @param mealType 'Breakfast' | 'Brunch' | 'Lunch' | 'Dinner'.
 * @returns SQL to pass wherever a `MealRef` is accepted. At most one row, thanks to the unique key on these columns.
 */
export function mealIdOf(serviceDate: string, hall: string, mealType: string): MealRef {
  return sql<string>`(SELECT ${meals.id} FROM ${meals}
    WHERE ${and(eq(meals.serviceDate, serviceDate), eq(meals.hall, hall), eq(meals.mealType, mealType))})`;
}
