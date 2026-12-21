"use client";

import { useEffect, useId, useRef, useState } from "react";
import { flushSync } from "react-dom";
import HappyBear, { ROLL_DISTANCE } from "@/components/HappyBear";
import { prefersReducedMotion } from "@/components/StarBurst";
import type { StreakData } from "@/lib/parseStreak";
import { useStreak } from "@/lib/useStreak";

interface StreakBearProps {
  /** Bumped by the dashboard after a rating is saved, so the streak is fetched again. */
  refreshKey: number;
}

/**
 * Builds the sentence for the bear's accessible name and tooltip: only the current streak, plus a nudge
 * when it needs one (the best streak lives on the History page).
 * @param streak The caller's streak.
 * @returns "5-day streak"; with ". Rate today to keep it" when only yesterday keeps the streak alive;
 *          "0-day streak. Rate a meal to start a streak" at 0.
 */
function streakMessage({ current, ratedToday }: StreakData): string {
  if (current === 0) return "0-day streak. Rate a meal to start a streak";
  return ratedToday ? `${current}-day streak` : `${current}-day streak. Rate today to keep it`;
}

/**
 * The happy polar bear next to the avatar in the dashboard header, with the current rating streak on
 * its belly (Step 8, SystemDesign.md #38). Tapping or hovering shows the current streak. Reloads after
 * each saved rating (`refreshKey`); when the streak went up, the belly number rolls like a slot machine
 * (old number slides up and out, new one slides in) and then the bear pops (briefly grows and settles).
 * No animation on first load, when the number stays the same or goes down, with reduced motion, or in
 * browsers without the Web Animations API. Renders nothing if the streak can't be loaded.
 * @param refreshKey Changes after a rating is saved.
 */
function StreakBear({ refreshKey }: StreakBearProps) {
  const streak = useStreak(refreshKey);
  const [open, setOpen] = useState(false);
  // While rolling: the number we roll away from (drawn above the new one). null = not rolling.
  const [rollFrom, setRollFrom] = useState<number | null>(null);
  // The last streak we showed, to tell "went up" from first load (null) or no change.
  const shownRef = useRef<number | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const rollRef = useRef<SVGGElement>(null);
  const tooltipId = useId();

  // Decide whether a newly loaded streak deserves the animation.
  useEffect(() => {
    if (!streak) return;
    const before = shownRef.current;
    shownRef.current = streak.current;
    const canAnimate = typeof svgRef.current?.animate === "function" && !prefersReducedMotion();
    if (before !== null && streak.current > before && canAnimate) setRollFrom(before);
  }, [streak]);

  // Run the roll, then the pop. Web Animations API with inline keyframes (not globals.css), like
  // StarBurst: self-contained, and immune to the dev server serving a stale stylesheet.
  useEffect(() => {
    if (rollFrom === null) return;
    let cancelled = false;
    async function play() {
      const roll = rollRef.current?.animate(
        [{ transform: "translateY(0)" }, { transform: `translateY(-${ROLL_DISTANCE}px)` }],
        // A small overshoot, like a slot reel landing. fill "forwards" holds the end position after the
        // roll finishes; without it the group would jump back and flash the OLD number in the center
        // until React re-rendered.
        { duration: 450, easing: "cubic-bezier(.2,.9,.3,1.2)", fill: "forwards" },
      );
      await roll?.finished.catch(() => {});
      if (cancelled) return;
      // Draw the new number alone in the center right now (flushSync = re-render before this line ends),
      // and only then release the held position, so no frame shows the old number.
      flushSync(() => setRollFrom(null));
      roll?.cancel();
      const pop = svgRef.current?.animate(
        [{ transform: "scale(1)" }, { transform: "scale(1.25)" }, { transform: "scale(1)" }],
        { duration: 350, easing: "ease-out" },
      );
      await pop?.finished.catch(() => {});
    }
    play();
    return () => {
      cancelled = true;
    };
  }, [rollFrom]);

  if (!streak) return null;
  const message = streakMessage(streak);

  return (
    <span className="relative" onMouseEnter={() => setOpen(true)} onMouseLeave={() => setOpen(false)}>
      <button
        type="button"
        aria-label={message}
        aria-describedby={open ? tooltipId : undefined}
        // Open (not toggle) on click: with a mouse, hovering has already opened it, and a toggle would
        // close it again. Tapping elsewhere (blur), Escape or moving the mouse away closes it.
        onClick={() => setOpen(true)}
        onBlur={() => setOpen(false)}
        onKeyDown={(e) => {
          if (e.key === "Escape") setOpen(false);
        }}
        className="flex min-h-11 min-w-11 cursor-pointer items-center justify-center rounded-full
          focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cream"
      >
        <HappyBear value={streak.current} rollFrom={rollFrom} svgRef={svgRef} rollRef={rollRef} className="h-11 w-10" />
      </button>
      {open && (
        <span
          id={tooltipId}
          role="tooltip"
          className="absolute right-0 top-full z-50 mt-1 w-max max-w-56 rounded-md border border-line bg-cream-light px-3 py-2 text-sm text-ink shadow-lg"
        >
          {message}
        </span>
      )}
    </span>
  );
}

export default StreakBear;
