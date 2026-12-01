import { useEffect, useState } from "react";
import StarFraction from "@/components/StarFraction";
import { authFetch } from "@/lib/authFetch";
import { avatarLetter } from "@/lib/avatar";

/** One row of GET /api/ratings/:hall/:meal/all. */
interface RatingRow {
  _id: string;
  rating: number;
  user?: { username?: string };
  /** True on the caller's own rating (the server compares ids; ids are never sent). */
  isMine?: boolean;
}

interface AllRatingsProps {
  hall: string;
  meal: string;
  /** Changing this value makes the list reload (bumped after a rating is saved). */
  refreshKey: number;
}

/**
 * Counts how many ratings each whole-star score got.
 * @param ratings The raw scores (0.5 steps, 0.5 to 5).
 * @returns Counts for 5, 4, 3, 2, 1 stars in that order. A half-star score counts toward the star it
 *          rounds up to (4.5 is a 5), so the counts always add up to the number of ratings.
 */
function breakdown(ratings: RatingRow[]): { stars: number; count: number }[] {
  return [5, 4, 3, 2, 1].map((stars) => ({
    stars,
    count: ratings.filter((r) => Math.min(5, Math.max(1, Math.round(r.rating))) === stars).length,
  }));
}

/**
 * Draws a score as five stars, each filled by its share (4.5 = four full and one half). The stars are
 * one image to screen readers, labelled with the score.
 * @param score The rating, 0.5 to 5.
 */
function StarRow({ score }: { score: number }) {
  return (
    <span role="img" aria-label={`${score} out of 5 stars`} className="flex">
      {[0, 1, 2, 3, 4].map((i) => (
        <StarFraction key={i} fraction={score - i} size={16} className="h-4 w-4" />
      ))}
    </span>
  );
}

/**
 * Lists everyone's score for today's meal, highest first, under a bar chart of how many ratings each star
 * score got. Loads on mount and whenever its props change.
 */
function AllRatings({ hall, meal, refreshKey }: AllRatingsProps) {
  const [ratings, setRatings] = useState<RatingRow[]>([]);
  const [loading, setLoading] = useState(true);
  const frontEndUrl = process.env.NEXT_PUBLIC_FRONTEND_URL;

  useEffect(() => {
    // Ignore a response for a hall/meal the user has already left.
    let cancelled = false;
    const fetchRatings = async () => {
      try {
        const res = await authFetch(`${frontEndUrl}/api/ratings/${encodeURIComponent(hall)}/${encodeURIComponent(meal)}/all`);
        const data = await res.json();
        if (!cancelled) {
          if (res.ok) setRatings(data.ratings || []);
          else console.error(data.message);
        }
      } catch (err) {
        console.error("Error fetching all ratings:", err);
      } finally {
        if (!cancelled) setLoading(false);
      }
    };

    if (hall && meal) {
      // Clear first so a failed request can't leave the previous hall's ratings on screen.
      setRatings([]);
      setLoading(true);
      fetchRatings();
    }
    return () => {
      cancelled = true;
    };
  }, [hall, meal, refreshKey, frontEndUrl]);

  return (
    <section className="min-h-full rounded-md border border-line bg-cream-light p-3">
      <h2 className="mb-2 border-b border-line pb-1 text-xl font-semibold text-brick">All ratings</h2>
      {loading ? (
        <p className="py-2 text-center text-ink-soft">Loading ratings...</p>
      ) : ratings.length === 0 ? (
        <p className="py-2 text-center text-ink-soft">No ratings yet.</p>
      ) : (
        <>
          <div className="mb-2 space-y-1.5 border-b border-line pb-3">
            {breakdown(ratings).map(({ stars, count }) => (
              <div key={stars} data-testid="breakdown-row" className="flex items-center gap-2.5 text-[13px] text-ink-soft">
                <span className="w-5 text-right">{stars}★</span>
                <span aria-hidden="true" className="h-2 flex-1 overflow-hidden rounded-full bg-panel">
                  <span className="block h-full bg-brick" style={{ width: `${(count / ratings.length) * 100}%` }} />
                </span>
                <span className="w-6">{count}</span>
              </div>
            ))}
          </div>
          <ul className="grid gap-2.5 lg:grid-cols-2 lg:gap-x-3.5">
            {[...ratings] // copy first: sort() would otherwise mutate state
              .sort((a, b) => b.rating - a.rating)
              .map((r) => (
                // Style A1: a card per rating with a letter avatar, the name (+ "You"), then stars and the number.
                <li key={r._id} className="flex items-center gap-2.5 rounded-xl border border-line bg-white px-3 py-2.5 shadow-[0_1px_2px_rgba(35,31,32,0.08)]">
                  <span
                    data-testid="avatar"
                    aria-hidden="true"
                    className="flex h-9 w-9 flex-none items-center justify-center rounded-full bg-panel font-heading text-lg font-semibold text-brick-dark"
                  >
                    {avatarLetter(r.user?.username) || "?"}
                  </span>
                  <span className="flex min-w-0 flex-col gap-0.5">
                    <span className="flex items-center gap-1.5">
                      <span className="truncate font-semibold text-ink">{r.user?.username || "Anonymous"}</span>
                      {r.isMine && (
                        <span className="rounded-full bg-brick px-1.5 py-px text-[11px] font-semibold uppercase tracking-[0.08em] text-cream">
                          You
                        </span>
                      )}
                    </span>
                    <span className="flex items-center gap-1.5">
                      <StarRow score={r.rating} />
                      <span className="text-sm font-semibold text-brick">{r.rating}</span>
                    </span>
                  </span>
                </li>
              ))}
          </ul>
        </>
      )}
    </section>
  );
}

export default AllRatings;
