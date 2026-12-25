import { z } from "zod";
import { HALLS } from "../menus/menuService";

/** Every meal name the app knows (weekdays: Breakfast/Lunch/Dinner; weekends: Brunch/Dinner). */
export const MEALS = ["Breakfast", "Brunch", "Lunch", "Dinner"] as const;

// Allow-lists shared by every route that names a meal by hall + meal (ratings, comments), so they can't
// drift apart. Without them any string would create a `meals` row (e.g. "Snack"). The hall list is the
// menu service's `HALLS`, so a new hall is added in one place.
/** zod schema for a dining hall name. */
export const hallSchema = z.enum(HALLS);
/** zod schema for a meal name. */
export const mealSchema = z.enum(MEALS);
/**
 * zod schema for "which meal": hall + meal. The date is deliberately absent: the server decides the
 * day (dayKey), never the client.
 */
export const mealKeySchema = z.object({ hall: hallSchema, meal: mealSchema });
