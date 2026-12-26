import { useEffect, useState } from "react";
import { toast } from "react-toastify";
import "react-toastify/dist/ReactToastify.css";
import StarFraction from "@/components/ratings/StarFraction";
import StarBurst, { prefersReducedMotion } from "@/components/ratings/StarBurst";
import { formatScore, nextScore, type LastPress } from "@/lib/starScore";
import { authFetch } from "@/lib/authFetch";

interface StarRatingProps {
  /** Dining hall name, e.g. "Thorne". */
  activeTab: string;
  /** Meal name, e.g. "Lunch". */
  meal: string;
  /**
   * The server's current service day (YYYY-MM-DD). Not sent anywhere: it only makes the saved score reload
   * when the day rolls over while the hall and meal name stay the same (otherwise yesterday's score would
   * stay on screen and could overwrite today's rating).
   */
  day?: string;
  /** Called after a rating is saved so the parent can refresh averages. */
  onSubmitSuccess?: () => void;
}

/**
 * Rating input for one hall's meal. Click a star once for a full star; click the same star again
 * quickly (see DOUBLE_CLICK_MS) for a half star. Loads the user's saved rating, and sends the
 * chosen score only when "Submit Rating" is pressed.
 */
function StarRating({ activeTab, meal, day, onSubmitSuccess }: StarRatingProps) {
  const [rating, setRating] = useState(0);
  const [hover, setHover] = useState<number | null>(null);
  // Remembers the last press for double-click timing; not set by a rating loaded from the server.
  const [lastPress, setLastPress] = useState<LastPress | null>(null);
  // 0 = no burst on screen. Each successful save bumps it; used as the burst's `key` so a quick second
  // save restarts the animation instead of being ignored.
  const [burst, setBurst] = useState(0);
  const frontEndUrl = process.env.NEXT_PUBLIC_FRONTEND_URL;

  useEffect(() => {
    setRating(0);
    setHover(null);
    setLastPress(null);
    if (!meal || !activeTab) return;

    // Set when the user switches tab before the response arrives, so a stale rating isn't shown.
    let cancelled = false;
    const fetchUserRating = async () => {
      try {
        const res = await authFetch(`${frontEndUrl}/api/ratings/user?hall=${encodeURIComponent(activeTab)}&meal=${encodeURIComponent(meal)}`);
        const data = await res.json();
        if (!res.ok) throw new Error(data.message);
        // Show the stars if the user already rated this meal.
        if (!cancelled) setRating(data.userRating || 0);
      } catch (err) {
        console.error("Error fetching user rating:", err instanceof Error ? err.message : err);
      }
    };

    fetchUserRating();
    return () => {
      cancelled = true;
    };
  }, [meal, activeTab, day, frontEndUrl]);

  /** Applies the single/double-click rule for a press on `star`. */
  const handlePress = (star: number) => {
    const next = nextScore({ score: rating, star, last: lastPress, now: Date.now() });
    setRating(next.score);
    setLastPress(next.last);
    // Stop the hover preview (a whole star) from hiding a half star while the pointer is still on it.
    setHover(null);
  };

  /**
   * Sends the chosen score to the server and toasts the outcome. Only after the server confirms the save,
   * plays the star burst on the Submit button (skipped when the user asked for reduced motion).
   */
  const handleSubmit = async () => {
    if (rating <= 0) {
      toast.error("Please select a rating before submitting.");
      return;
    }
    try {
      const res = await authFetch(`${frontEndUrl}/api/ratings`, {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ hall: activeTab, meal, rating }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.message || "Failed to submit rating.");

      toast.success(data.updated ? "Rating updated!" : "Successfully rated!");
      if (!prefersReducedMotion()) setBurst((b) => b + 1);
      if (onSubmitSuccess) onSubmitSuccess();
    } catch (err) {
      toast.error("Error submitting rating: " + (err instanceof Error ? err.message : String(err)));
    }
  };

  // Hover previews a whole star; otherwise show the chosen (possibly half) score.
  const shown = hover ?? rating;

  return (
    <div className="flex flex-col gap-1.5 lg:gap-2">
      <div className="flex items-center justify-between">
        <span className="font-heading text-lg font-semibold lg:text-xl">Your rating</span>
        {/* Star + numeric value, like the old design */}
        <span className="flex items-center gap-1.5">
          <StarFraction fraction={1} size={20} className="h-5 w-5" />
          <span className="text-base font-semibold">{formatScore(rating)}</span>
        </span>
      </div>

      {/* Phone: stars and Submit share a row to save height. Desktop: Submit goes under the stars. */}
      <div className="flex items-center gap-2 lg:flex-col lg:items-stretch lg:gap-2.5">
        <div className="flex">
          {[1, 2, 3, 4, 5].map((star) => {
            const fill = Math.max(0, Math.min(1, shown - (star - 1)));
            const kind = fill === 1 ? "full" : fill === 0 ? "empty" : "half";
            return (
              // A real button: reachable by keyboard and announced by screen readers.
              // touch-manipulation stops a double-tap from zooming the page on phones.
              <button
                key={star}
                type="button"
                aria-label={`Rate ${star} stars`}
                className="flex h-11 w-11 cursor-pointer touch-manipulation items-center justify-center select-none
                           rounded focus-visible:outline-2 focus-visible:outline-brick lg:h-12 lg:w-12"
                onClick={() => handlePress(star)}
                onMouseEnter={() => setHover(star)}
                onMouseLeave={() => setHover(null)}
              >
                <span data-testid={`star-${kind}`} className="block">
                  <StarFraction fraction={fill} size={36} outlined className="h-9 w-9 lg:h-10 lg:w-10" />
                </span>
              </button>
            );
          })}
        </div>

        <button
          type="button"
          onClick={handleSubmit}
          className="relative min-h-11 min-w-0 flex-1 cursor-pointer rounded-[10px] bg-brick px-3 font-semibold text-cream transition-colors
                     hover:bg-brick-dark focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brick lg:min-h-12 lg:flex-none"
        >
          Submit Rating
          {/* `relative` on the button makes the stars fly out from its center. */}
          {burst > 0 && <StarBurst key={burst} onDone={() => setBurst(0)} />}
        </button>
      </div>

      <p className="text-xs text-ink-soft lg:text-[13px]">Click once for a full star, double-click for a half star.</p>
    </div>
  );
}

export default StarRating;
