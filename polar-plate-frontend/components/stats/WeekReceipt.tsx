"use client";

import { useId, useState } from "react";
import { mainDishes } from "@/lib/mainDishes";
import type { WeekPick } from "@/lib/parseStats";
import { formatShortDate } from "./format";

/**
 * Torn paper edge on the top and bottom of a receipt: two rows of triangles cut out with a CSS mask.
 * Inline style (not globals.css) so it ships with the component.
 */
const ZIGZAG =
  "conic-gradient(from -45deg at bottom,#0000,#000 1deg 89deg,#0000 90deg) bottom/16px 51% repeat-x," +
  "conic-gradient(from 135deg at top,#0000,#000 1deg 89deg,#0000 90deg) top/16px 51% repeat-x";

/** Navy of the "Lowest average" receipt. Only used here, so it is not a theme token. */
const NIGHT = "#22304A";

/**
 * Per-kind look. Best and Lowest are the big receipts; Most rated is smaller, but its ratings count is
 * the loudest number on it, because that count is why it was picked.
 */
const LOOK = {
  best: {
    wrap: "-rotate-[1.2deg]",
    head: "bg-gold text-ink",
    title: "text-[30px] lg:text-[34px]",
    meal: "text-[26px] lg:text-[30px]",
    count: "text-4xl lg:text-[40px]",
    average: "text-[58px] lg:text-[72px]",
  },
  low: {
    wrap: "rotate-[1deg]",
    head: "text-cream",
    title: "text-[30px] lg:text-[34px]",
    meal: "text-[26px] lg:text-[30px]",
    count: "text-4xl lg:text-[40px]",
    average: "text-[58px] lg:text-[72px]",
  },
  most: {
    // Narrower on phones, set to the right so it reads as the smaller, third receipt.
    wrap: "-rotate-[0.6deg] w-[88%] justify-self-end lg:mt-10 lg:w-auto",
    head: "bg-brick text-cream",
    title: "text-[22px] lg:text-2xl",
    meal: "text-[22px] lg:text-[23px]",
    count: "text-[44px] lg:text-[46px] text-brick",
    average: "text-3xl",
  },
} as const;

type Props = {
  /** Which weekly stat this is: it picks the colors and sizes. */
  kind: keyof typeof LOOK;
  /** Heading, e.g. "Best average". Also the name screen readers announce for the receipt. */
  title: string;
  /** The meal, or null when no meal qualifies this week. */
  pick: WeekPick | null;
  /** Text shown when `pick` is null. */
  empty: string;
};

/**
 * One weekly stat printed as a receipt: a colored head with the title, then the meal and its day, its
 * main dishes as line items (with a "View full menu" button for the other categories), and the totals:
 * ratings count and average. A <section> with a heading is announced as a named region, so screen
 * readers can jump between receipts. The full menu opens per receipt (local state).
 */
function WeekReceipt({ kind, title, pick, empty }: Props) {
  const look = LOOK[kind];
  const id = useId();
  const [expanded, setExpanded] = useState(false);

  const mains = pick ? mainDishes(pick.items) : [];
  // The main dishes are always shown, so the button only reveals the other categories (if there are any).
  const otherCategories = (pick?.items ?? []).filter((c) => c.category.toLowerCase() !== "main course");

  return (
    // The wrapper carries the tilt and a hard ink shadow; drop-shadow (not box-shadow) follows the torn edge.
    <section aria-labelledby={`${id}-title`} className={`drop-shadow-[5px_6px_0_#231F20] ${look.wrap}`}>
      <div className="bg-[#FFFDF7] pb-[18px] text-ink" style={{ mask: ZIGZAG, WebkitMask: ZIGZAG }}>
        <div
          className={`flex items-center gap-2.5 px-5 pb-3.5 pt-[22px] ${look.head}`}
          style={kind === "low" ? { backgroundColor: NIGHT } : undefined}
        >
          {kind === "best" && (
            <svg viewBox="0 0 24 24" aria-hidden="true" className="h-[26px] w-[26px] shrink-0 lg:h-[30px] lg:w-[30px]">
              <path d="M12 2l3 6.9 7.5.6-5.7 4.9 1.8 7.3L12 17.8 5.4 21.7l1.8-7.3L1.5 9.5 9 8.9z" fill="currentColor" />
            </svg>
          )}
          <h3 id={`${id}-title`} className={`font-heading font-extrabold leading-none ${look.title}`}>
            {title}
          </h3>
        </div>

        <div className="px-5 pt-3.5 text-[15px]">
          {!pick ? (
            <p className="pb-2 text-ink-soft">{empty}</p>
          ) : (
            <>
              <p className={`font-heading font-extrabold leading-[1.05] ${look.meal}`}>{`${pick.hall} ${pick.meal}`}</p>
              <p className="mt-0.5 text-ink-soft">{formatShortDate(pick.date)}</p>
              <hr className="my-3.5 border-0 border-t-2 border-dashed border-[#C9BFAE]" />

              {pick.items === null ? (
                <p className="text-ink-soft">Menu not available.</p>
              ) : (
                <>
                  {mains.length === 0 ? <p className="text-ink-soft">No main dishes listed.</p> : <DishList dishes={mains} />}
                  {otherCategories.length > 0 && (
                    <>
                      <button
                        type="button"
                        aria-expanded={expanded}
                        aria-controls={`${id}-menu`}
                        onClick={() => setExpanded((open) => !open)}
                        className="mt-3 inline-flex min-h-11 cursor-pointer items-center rounded-full border-2 border-ink px-4 font-semibold focus-visible:outline-3 focus-visible:outline-offset-2 focus-visible:outline-brick"
                      >
                        {expanded ? "Main dishes only" : "View full menu"}
                      </button>
                      {expanded && (
                        <div id={`${id}-menu`}>
                          {otherCategories.map((c, i) => (
                            <div key={`${c.category}-${i}`}>
                              <p className="mb-0.5 mt-2.5 text-[13px] font-bold text-ink-soft">{c.category}</p>
                              <DishList dishes={c.items} />
                            </div>
                          ))}
                        </div>
                      )}
                    </>
                  )}
                </>
              )}

              <hr className="my-3.5 border-0 border-t-2 border-dashed border-[#C9BFAE]" />
              {/* Totals, like the bottom of a receipt: label on the left, number on the right. */}
              <dl>
                <div className="flex items-baseline justify-between gap-2.5">
                  <dt className="font-semibold">Ratings</dt>
                  <dd className={`whitespace-nowrap font-heading font-extrabold leading-none ${look.count}`}>{pick.count}</dd>
                </div>
                <div className="mt-1.5 flex items-baseline justify-between gap-2.5">
                  <dt className="font-semibold">Average</dt>
                  <dd
                    className={`whitespace-nowrap font-heading font-extrabold leading-[0.9] ${look.average}`}
                    style={kind === "low" ? { color: NIGHT } : undefined}
                  >
                    {pick.average}
                    <span className="text-xl font-semibold text-ink-soft"> /5</span>
                  </dd>
                </div>
              </dl>
            </>
          )}
        </div>
      </div>
    </section>
  );
}

/**
 * Dishes as receipt lines: each name followed by a dotted leader to the right edge (a line with no price).
 * @param props.dishes Dish names, in menu order.
 */
function DishList({ dishes }: { dishes: string[] }) {
  return (
    <ul className="leading-[1.7]">
      {dishes.map((dish, i) => (
        <li
          key={i}
          className="flex items-baseline gap-2 after:min-w-4 after:flex-1 after:border-b-2 after:border-dotted after:border-line after:content-['']"
        >
          {dish}
        </li>
      ))}
    </ul>
  );
}

export default WeekReceipt;
