import type { ReactNode } from "react";
import MealMenu from "@/components/profile/MealMenu";
import type { HistoryEntry } from "@/lib/parseHistory";

/**
 * Formats a meal day for display. The string is split by hand rather than passed to `new Date(string)`,
 * which would read it as UTC midnight and show the previous day in US time zones.
 * @param serviceDate The server's meal day, 'YYYY-MM-DD'.
 * @param month "short" for a card, "long" for a heading.
 * @returns e.g. "Nov 12, 2026" or "November 12, 2026".
 */
export function formatDay(serviceDate: string, month: "short" | "long" = "short"): string {
  const [y, m, d] = serviceDate.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString("en-US", { month, day: "numeric", year: "numeric" });
}

/**
 * Draws the filled star inside the round "Favorite" pin badge. It is announced as "Favorite" (role img),
 * so screen readers hear that the tile is a favorite even though the badge is purely visual.
 * @param className Size and color classes (the star uses `currentColor`).
 * @returns An SVG element.
 */
function StarIcon({ className }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" className={className} role="img" aria-label="Favorite">
      <polygon points="12,2 15,9 22,9.5 16.5,14 18.5,21 12,17 5.5,21 7.5,14 2,9.5 9,9" fill="currentColor" />
    </svg>
  );
}

interface RatedMealProps {
  entry: HistoryEntry;
  /** False under a day heading, which already says the date. */
  showDate?: boolean;
  /** Level of the meal's heading: one below the heading of the group it is in. */
  headingLevel?: 3 | 4;
  /** True to show the whole menu instead of just the main dishes. */
  expanded?: boolean;
  /** Controls next to the score: the 3-dot menu (`RatingActions`). */
  actions?: ReactNode;
  /** Extra content below the menu, like the delete question. */
  children?: ReactNode;
}

/**
 * One rated meal as a list item: hall, meal, day, score and the menu preview. A favorite is marked on the
 * tile itself: a brick outline and a round star "pin" badge on the corner (SystemDesign.md #34). Read-only by
 * itself; what can be done with it is up to the `actions` passed in.
 */
function RatedMeal({ entry, showDate = true, headingLevel = 3, expanded = false, actions, children }: RatedMealProps) {
  const Heading = headingLevel === 3 ? "h3" : "h4";
  return (
    <li
      className={`relative rounded-lg bg-cream-light p-4 md:p-5 ${
        entry.isFavorite ? "border-2 border-brick" : "border border-line"
      }`}
    >
      {entry.isFavorite && (
        // The "pin": a round brick badge sitting over the tile's top-left corner.
        <span className="absolute -left-3 -top-3 flex h-8 w-8 items-center justify-center rounded-full border-2 border-cream bg-brick">
          <StarIcon className="h-4 w-4 text-gold" />
        </span>
      )}
      {/* Without the date there is only one line on the left, so it is centered next to the score. */}
      <div className={`flex justify-between gap-3 ${showDate ? "items-start" : "items-center"}`}>
        <div className="min-w-0">
          <Heading className="font-heading text-lg font-semibold text-ink">{`${entry.hall} ${entry.mealType}`}</Heading>
          {showDate && <p className="text-base font-semibold text-ink">{formatDay(entry.serviceDate)}</p>}
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <span
            aria-label={`Rated ${entry.score} out of 5`}
            className="whitespace-nowrap rounded-lg bg-brick px-2.5 py-1 text-lg font-semibold text-cream"
          >
            ★ {entry.score}
          </span>
          {actions}
        </div>
      </div>
      <div className="mt-3"><MealMenu items={entry.items} expanded={expanded} /></div>
      {children}
    </li>
  );
}

export default RatedMeal;
