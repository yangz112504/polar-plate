import { useEffect, useRef, useState } from "react";

/** How many stars fly out per burst. */
const STAR_COUNT = 12;
/** How long each star flies, in ms. All stars share it, so they all finish together. */
const DURATION_MS = 800;

/** Where one star ends up, relative to the burst's center, and how it looks. */
interface BurstStar {
  dx: number;
  dy: number;
  rotate: number;
  size: number;
}

/**
 * Picks a random end point for each star. The stars are spread evenly around a circle and then nudged by
 * a random amount, so the burst looks lively but never leaves a big gap on one side.
 * @returns One entry per star: offset in px (dx, dy), end rotation in degrees, and size in px.
 */
function makeStars(): BurstStar[] {
  return Array.from({ length: STAR_COUNT }, (_, i) => {
    const angle = ((i / STAR_COUNT) * 360 + (Math.random() - 0.5) * 24) * (Math.PI / 180);
    const distance = 80 + Math.random() * 60;
    return {
      dx: Math.cos(angle) * distance,
      dy: Math.sin(angle) * distance,
      rotate: (Math.random() - 0.5) * 360,
      size: 12 + Math.random() * 10,
    };
  });
}

/**
 * Tells whether the user asked their device for less motion ("reduce motion" in the OS settings).
 * @returns True if they did; false if not, or if the browser can't tell.
 */
export function prefersReducedMotion(): boolean {
  return typeof window !== "undefined" && !!window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
}

interface StarBurstProps {
  /** Called once the stars have finished flying, so the parent can remove the burst. */
  onDone?: () => void;
}

/**
 * A one-shot burst of brick-red stars from the center of its positioned parent (the parent needs
 * `position: relative`). Mount it with a new `key` to play it again. Decorative only: hidden from screen
 * readers and never catches clicks.
 *
 * The motion uses the Web Animations API (`element.animate()`) and every style is inline, so the burst
 * depends on no stylesheet. (A first version used CSS @keyframes in globals.css; when that CSS didn't
 * reach the page, the stars just sat stacked in the button.)
 */
function StarBurst({ onDone }: StarBurstProps) {
  // Lazy initial state: the random directions are picked once per burst, not on every render.
  const [stars] = useState(makeStars);
  const refs = useRef<(SVGSVGElement | null)[]>([]);
  // Kept in a ref so a new `onDone` function from the parent's re-render doesn't restart the animation.
  const onDoneRef = useRef(onDone);
  onDoneRef.current = onDone;

  useEffect(() => {
    const animations = refs.current.flatMap((el, i) => {
      // Browsers without the API (and the test DOM) just skip the motion.
      if (!el || typeof el.animate !== "function") return [];
      const { dx, dy, rotate } = stars[i];
      return [
        el.animate(
          [
            // Start small and centered (translate -50% centers the star on its own middle).
            { transform: "translate(-50%, -50%) scale(0.3) rotate(0deg)", opacity: 1 },
            // Stay fully visible for most of the flight...
            { opacity: 1, offset: 0.7 },
            // ...then land at its own spot, spun, and faded out.
            { transform: `translate(calc(-50% + ${dx}px), calc(-50% + ${dy}px)) scale(1) rotate(${rotate}deg)`, opacity: 0 },
          ],
          // Fast start, slow finish: reads as a "pop". `forwards` keeps the faded end state.
          { duration: DURATION_MS, easing: "cubic-bezier(0.2, 0.7, 0.3, 1)", fill: "forwards" },
        ),
      ];
    });

    if (animations.length === 0) {
      onDoneRef.current?.();
      return;
    }
    let active = true;
    Promise.all(animations.map((a) => a.finished))
      .then(() => {
        if (active) onDoneRef.current?.();
      })
      .catch(() => {}); // `finished` rejects when an animation is cancelled (on unmount); nothing to do.
    return () => {
      active = false;
      animations.forEach((a) => a.cancel());
    };
  }, [stars]);

  return (
    <span aria-hidden="true" data-testid="star-burst" className="pointer-events-none absolute inset-0 z-10">
      {stars.map((s, i) => (
        <svg
          key={i}
          ref={(el) => {
            refs.current[i] = el;
          }}
          viewBox="0 0 24 24"
          width={s.size}
          height={s.size}
          className="text-brick"
          // Inline on purpose (see the docstring): centered in the button, hidden until animated.
          style={{ position: "absolute", left: "50%", top: "50%", opacity: 0 }}
        >
          <path fill="currentColor" className="stroke-cream" strokeWidth={1.5} strokeLinejoin="round" d="M12 2l2.9 6.9 7.1.6-5.4 4.7 1.6 7L12 17.5 5.8 21.2l1.6-7L2 9.5l7.1-.6z" />
        </svg>
      ))}
    </span>
  );
}

export default StarBurst;
