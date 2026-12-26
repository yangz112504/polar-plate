"use client";

import { Flame } from "lucide-react";
import { useEffect, useId, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { prefersReducedMotion } from "@/components/ratings/StarBurst";
import type { StreakData } from "@/lib/parseStreak";
import { useStreak } from "@/lib/useStreak";

interface StreakFlameProps {
  /** Bumped by the dashboard after a rating is saved, so the streak is fetched again. */
  refreshKey: number;
}

/**
 * Builds the sentence for the button's accessible name and tooltip: only the current streak, plus a nudge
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
 * The streak in the dashboard header: a flame and the number of days in a pill, gray until you rate today, then gold
 * (SystemDesign.md #38, #43; the happy bear lives on in the History banner). Tapping or hovering shows the
 * streak in words. Reloads after each saved rating (`refreshKey`); when the streak went up, the number rolls
 * like a slot machine (old number slides up and out, new one slides in) and then the flame pops (briefly
 * grows and settles). No animation on first load, when the number stays the same or goes down, with reduced
 * motion, or in browsers without the Web Animations API. Renders nothing if the streak can't be loaded.
 * @param refreshKey Changes after a rating is saved.
 */
function StreakFlame({ refreshKey }: StreakFlameProps) {
  const streak = useStreak(refreshKey);
  const [open, setOpen] = useState(false);
  // While rolling: the number we roll away from (drawn above the new one). null = not rolling.
  const [rollFrom, setRollFrom] = useState<number | null>(null);
  // The last streak we showed, to tell "went up" from first load (null) or no change.
  const shownRef = useRef<number | null>(null);
  const flameRef = useRef<SVGSVGElement>(null);
  const rollRef = useRef<HTMLSpanElement>(null);
  const tooltipId = useId();

  // Decide whether a newly loaded streak deserves the animation.
  useEffect(() => {
    if (!streak) return;
    const before = shownRef.current;
    shownRef.current = streak.current;
    const canAnimate = typeof flameRef.current?.animate === "function" && !prefersReducedMotion();
    if (before !== null && streak.current > before && canAnimate) setRollFrom(before);
  }, [streak]);

  // Run the roll, then the pop. Web Animations API with inline keyframes (not globals.css), like
  // StarBurst: self-contained, and immune to the dev server serving a stale stylesheet.
  useEffect(() => {
    if (rollFrom === null) return;
    let cancelled = false;
    // The rolling group is two lines tall (old number, new number), so -50% is exactly one line.
    async function play() {
      const roll = rollRef.current?.animate(
        [{ transform: "translateY(0)" }, { transform: "translateY(-50%)" }],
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
      const pop = flameRef.current?.animate(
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
        {/* A solid pill as tall as the avatar beside it, so it stands out from the bricks. Gold = safe for today. */}
        <span
          data-testid="streak-pill"
          className={`flex h-9 items-center gap-1 rounded-full pl-1.5 pr-3 transition-colors lg:h-10
            ${streak.ratedToday ? "bg-gold text-ink" : "bg-panel text-ink-soft"}`}
        >
          <Flame
            ref={flameRef}
            data-testid="streak-flame"
            aria-hidden="true"
            fill="currentColor"
            className={`h-6 w-6 flex-none ${streak.ratedToday ? "text-brick" : "text-[#8A8178]"}`}
          />
          {/* A window one line tall; while rolling, the old number slides out of it and the new one in. */}
          <span className="block h-6 overflow-hidden text-[19px] font-bold leading-6">
            <span ref={rollRef} className="block">
              {rollFrom !== null && <span className="block">{rollFrom}</span>}
              <span className="block">{streak.current}</span>
            </span>
          </span>
        </span>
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

export default StreakFlame;
