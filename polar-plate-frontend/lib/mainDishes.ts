import type { MenuCategory } from "@/lib/parseMenu";

/**
 * Picks out the main dishes of a stored menu: every dish under a "Main Course" category (any letter
 * case). This is what students look for first, so the history list shows only these until a row is
 * expanded to the full menu. Bowdoin's own category name lives only here, so a rename touches one place.
 * @param menu The meal's stored menu, or null when no menu was ever stored for it.
 * @returns The dish names in menu order; empty if there is no Main Course or no menu.
 */
export function mainDishes(menu: MenuCategory[] | null): string[] {
  if (!menu) return [];
  return menu.filter((c) => c.category.toLowerCase() === "main course").flatMap((c) => c.items);
}
