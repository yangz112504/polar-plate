import { mainDishes } from "@/lib/mainDishes";
import type { MenuCategory } from "@/lib/parseMenu";

interface MealMenuProps {
  /** The meal's saved menu, or null if none was ever saved. */
  items: MenuCategory[] | null;
  /** True to show the whole menu instead of just the main dishes. */
  expanded: boolean;
}

/**
 * What a past or present meal served: the main dishes as menu-card lines and, when expanded, the other
 * categories as labelled chips below them. Used by the rating history and by message conversations.
 */
function MealMenu({ items, expanded }: MealMenuProps) {
  if (items === null) return <p className="text-sm text-ink-soft">Menu not available.</p>;
  const mains = mainDishes(items);
  // The main dishes stay as the lines above, so only the other categories become chips.
  const otherCategories = items.filter((c) => c.category.toLowerCase() !== "main course");

  return (
    <>
      {mains.length === 0 ? (
        <p className="text-sm text-ink-soft">No main dishes listed.</p>
      ) : (
        <div className="space-y-1.5">
          {mains.map((dish, i) => (
            <p key={i} data-testid="main-dish" className="flex items-center gap-2.5 font-heading text-[17px] font-semibold text-ink">
              <span aria-hidden="true" className="h-1.5 w-1.5 shrink-0 rotate-45 bg-brick" />
              {dish}
            </p>
          ))}
        </div>
      )}
      {expanded && (
        <div className="mt-3 space-y-2.5 border-t border-line pt-3">
          {otherCategories.map((c, i) => (
            <div key={`${c.category}-${i}`} className="flex flex-wrap items-center gap-1.5">
              <span className="w-24 shrink-0 text-xs font-semibold uppercase tracking-[0.1em] text-ink-soft">{c.category}</span>
              {c.items.map((dish, j) => (
                <span key={j} data-testid="dish-chip" className="rounded-full border border-line bg-cream px-3 py-0.5 text-sm text-ink">
                  {dish}
                </span>
              ))}
            </div>
          ))}
        </div>
      )}
    </>
  );
}

export default MealMenu;
