'use client';

import { useCallback, useEffect, useState } from "react";
import { toast } from "react-toastify";
import ConfirmPrompt from "@/components/profile/ConfirmPrompt";
import { authFetch } from "@/lib/authFetch";
import { mainDishes } from "@/lib/mainDishes";
import { parseHistory, type HistoryEntry, type HistoryPage } from "@/lib/parseHistory";

/** Ratings per page. */
export const PAGE_SIZE = 20;

/** Error toasts stay 4 seconds (the app default is shorter) so a message like "remove one first" can be read. */
const ERROR_TOAST = { autoClose: 4000 };

type Sort = "newest" | "oldest" | "highest" | "lowest";

/**
 * Formats a meal day for display. The string is split by hand rather than passed to `new Date(string)`,
 * which would read it as UTC midnight and show the previous day in US time zones.
 * @param serviceDate The server's meal day, 'YYYY-MM-DD'.
 * @returns e.g. "Nov 12, 2026".
 */
function formatDay(serviceDate: string): string {
  const [y, m, d] = serviceDate.split("-").map(Number);
  return new Date(y, m - 1, d).toLocaleDateString("en-US", { month: "short", day: "numeric", year: "numeric" });
}

const menuItemClass =
  "flex min-h-11 w-full cursor-pointer items-center rounded-md px-3 text-left text-[15px] font-medium text-ink " +
  "transition-colors hover:bg-panel focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-brick";

interface HistoryRowProps {
  entry: HistoryEntry;
  /** True when the whole menu is shown instead of just the main dishes. */
  expanded: boolean;
  menuOpen: boolean;
  /** True while the "delete this rating?" question is showing. */
  confirming: boolean;
  /** True while a request for this row is in flight. */
  busy: boolean;
  onToggleMenu: () => void;
  onToggleFavorite: () => void;
  onToggleExpanded: () => void;
  onAskDelete: () => void;
  onConfirmDelete: () => void;
  onCancelDelete: () => void;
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

/**
 * One rated meal: hall, meal, day, score, the menu preview and a 3-dot menu (pin to favorites, view
 * full menu, delete rating). A favorite is marked on the tile itself: a brick outline and a round star
 * "pin" badge on the corner (SystemDesign.md #34). The preview lists the main dishes as menu-card lines;
 * expanding shows the other categories as labelled chips. The 3-dot menu is a disclosure button
 * (`aria-expanded`), like the account menu.
 */
function HistoryRow(props: HistoryRowProps) {
  const { entry, expanded, menuOpen, confirming, busy } = props;
  const name = `${entry.hall} ${entry.mealType}`;
  const mains = mainDishes(entry.items);
  // In the full menu the main dishes stay as the lines above, so only the other categories become chips.
  const otherCategories = (entry.items ?? []).filter((c) => c.category.toLowerCase() !== "main course");

  let preview: React.ReactNode;
  if (entry.items === null) {
    preview = <p className="text-sm text-ink-soft">Menu not available.</p>;
  } else {
    preview = (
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
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h3 className="font-heading text-lg font-semibold text-ink">{name}</h3>
          <p className="text-sm text-ink-soft">{formatDay(entry.serviceDate)}</p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <span aria-label={`Rated ${entry.score} out of 5`} className="font-semibold text-brick">
            ★ {entry.score}
          </span>
          {/* data-menu-root lets the page tell "a press inside this menu" from "a press outside". */}
          <span className="relative" data-menu-root={entry.mealId}>
            <button
              type="button"
              id={`menu-trigger-${entry.mealId}`}
              aria-label={`Actions for ${name} on ${formatDay(entry.serviceDate)}`}
              aria-expanded={menuOpen}
              disabled={busy}
              onClick={props.onToggleMenu}
              className="flex min-h-11 min-w-11 cursor-pointer items-center justify-center rounded-full text-xl leading-none text-ink
                         hover:bg-panel disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brick"
            >
              <span aria-hidden="true">⋮</span>
            </button>
            {menuOpen && (
              <div className="absolute right-0 top-full z-20 mt-1 w-56 rounded-lg border border-line bg-cream-light p-1.5 shadow-lg">
                <button type="button" onClick={props.onToggleFavorite} className={menuItemClass}>
                  {entry.isFavorite ? "Remove from favorites" : "Pin to favorites"}
                </button>
                <button type="button" onClick={props.onToggleExpanded} className={menuItemClass}>
                  {expanded ? "Show main dishes only" : "View full menu"}
                </button>
                <button type="button" onClick={props.onAskDelete} className={`${menuItemClass} text-brick`}>
                  Delete rating
                </button>
              </div>
            )}
          </span>
        </div>
      </div>

      <div className="mt-3">{preview}</div>

      {confirming && (
        <div className="mt-4">
          <ConfirmPrompt label="Confirm delete rating" busy={busy} onConfirm={props.onConfirmDelete} onCancel={props.onCancelDelete}>
            Delete your rating for {name}? Its average will change.
          </ConfirmPrompt>
        </div>
      )}
    </li>
  );
}

/**
 * The user's rating history: sortable, 20 per page. Favorites (max 3) come first from the server, so they
 * appear only on page 1. Each row has a 3-dot menu: pin/unpin a favorite, view the full menu, delete the
 * rating. After any change the page is simply re-fetched, so what is shown always matches the server.
 * Side effects: GET /api/users/me/history on mount and whenever sort, page or a change requires it;
 * PUT/DELETE /api/favorites/:mealId and DELETE /api/ratings/:mealId; error toasts with the server's message.
 * @param onRatingDeleted Called after a rating was deleted on the server (not on failure, not for
 *        favorites), so the page can refresh what depends on ratings, like the streak card.
 */
function RatingHistory({ onRatingDeleted }: { onRatingDeleted?: () => void } = {}) {
  const frontEndUrl = process.env.NEXT_PUBLIC_FRONTEND_URL;
  const [sort, setSort] = useState<Sort>("newest");
  const [page, setPage] = useState(0);
  const [data, setData] = useState<HistoryPage | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [reloadKey, setReloadKey] = useState(0); // bumped to re-fetch after a change
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
  const [menuFor, setMenuFor] = useState<string | null>(null);
  const [confirmFor, setConfirmFor] = useState<string | null>(null);
  // Meals with a request still out. A set, not one id: two rows can be changing at once, and the first to
  // finish must not re-enable the other (that allowed a duplicate request).
  const [busyIds, setBusyIds] = useState<ReadonlySet<string>>(new Set());

  useEffect(() => {
    let cancelled = false; // a slow earlier response must not overwrite a newer one
    /**
     * Fetches the current page with the current sort and stores it. If the page came back empty after a
     * delete (and is not page 1), steps back one page instead. On failure marks the load as failed.
     */
    async function load() {
      try {
        const res = await authFetch(
          `${frontEndUrl}/api/users/me/history?sort=${sort}&limit=${PAGE_SIZE}&offset=${page * PAGE_SIZE}`,
        );
        const body = await res.json();
        if (!res.ok) throw new Error(body.message || `HTTP error! status ${res.status}`);
        const parsed = parseHistory(body);
        if (cancelled) return;
        // Deleting the last row of a page leaves it empty: step back to the previous page.
        if (parsed.entries.length === 0 && page > 0) setPage(page - 1);
        else {
          setData(parsed);
          setLoadFailed(false);
        }
      } catch (err) {
        console.error("Error loading history:", err instanceof Error ? err.message : err);
        if (!cancelled) setLoadFailed(true);
      }
    }
    load();
    return () => {
      cancelled = true;
    };
  }, [frontEndUrl, sort, page, reloadKey]);

  // While a row's menu is open: Escape closes it (focus returns to its button), and so does a press outside it.
  useEffect(() => {
    if (!menuFor) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setMenuFor(null);
        document.getElementById(`menu-trigger-${menuFor}`)?.focus();
      }
    };
    const onPointerDown = (e: PointerEvent) => {
      if (!(e.target as Element).closest(`[data-menu-root="${menuFor}"]`)) setMenuFor(null);
    };
    document.addEventListener("keydown", onKeyDown);
    document.addEventListener("pointerdown", onPointerDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("pointerdown", onPointerDown);
    };
  }, [menuFor]);

  /**
   * Sends one change for a meal (pin, unpin or delete), then re-fetches the page so the order and favorites
   * come from the server. While it runs, that row's menu is disabled; other rows stay usable.
   * @param mealId The meal being changed (marks its row busy, and closes its delete prompt when done).
   * @param path The API path, e.g. `/api/favorites/<id>`.
   * @param method PUT or DELETE.
   * Side effects: on failure shows the server's message in a 4 s error toast and changes nothing.
   * @returns true if the server accepted the change, false if it failed.
   */
  const send = useCallback(
    async (mealId: string, path: string, method: "PUT" | "DELETE"): Promise<boolean> => {
      setBusyIds((ids) => new Set(ids).add(mealId));
      try {
        const res = await authFetch(`${frontEndUrl}${path}`, { method });
        if (!res.ok) {
          const body = await res.json().catch(() => ({}));
          toast.error(body.message || "Something went wrong. Please try again.", ERROR_TOAST);
          return false;
        }
        setReloadKey((k) => k + 1);
        return true;
      } catch (err) {
        console.error("History request failed:", err instanceof Error ? err.message : err);
        toast.error("Couldn't reach the server. Please try again.", ERROR_TOAST);
        return false;
      } finally {
        setBusyIds((ids) => {
          const next = new Set(ids);
          next.delete(mealId);
          return next;
        });
        // Close the delete prompt only if it belongs to this meal; another row's prompt stays open.
        setConfirmFor((open) => (open === mealId ? null : open));
      }
    },
    [frontEndUrl],
  );

  /**
   * Shows the full menu for one row, or goes back to its main dishes. Other rows are not affected.
   * @param mealId The row's meal.
   */
  const toggleExpanded = (mealId: string) =>
    setExpanded((prev) => {
      const next = new Set(prev);
      if (!next.delete(mealId)) next.add(mealId);
      return next;
    });

  if (loadFailed && data === null) {
    return (
      <p role="alert" className="rounded-md border border-red-200 bg-red-100 p-2 text-sm text-red-700">
        Could not load your history. Please refresh the page.
      </p>
    );
  }
  if (data === null) return <p role="status" className="text-ink-soft">Loading your history…</p>;
  if (data.total === 0) return <p className="text-ink-soft">You haven&apos;t rated any meals yet.</p>;

  const totalPages = Math.max(1, Math.ceil(data.total / PAGE_SIZE));
  const buttonClass =
    "min-h-11 cursor-pointer rounded-md border border-brick px-5 font-medium text-brick transition-colors hover:bg-brick/10 " +
    "disabled:cursor-not-allowed disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brick";

  return (
    <div className="space-y-5">
      <div className="flex items-center gap-3">
        <label htmlFor="history-sort" className="text-sm font-medium text-ink-soft">
          Sort by
        </label>
        <select
          id="history-sort"
          value={sort}
          onChange={(e) => {
            setSort(e.target.value as Sort);
            setPage(0);
          }}
          className="min-h-11 rounded-md border border-line bg-cream-light px-3 text-ink focus-visible:outline-2 focus-visible:outline-brick"
        >
          <option value="newest">Newest</option>
          <option value="oldest">Oldest</option>
          <option value="highest">Highest rated</option>
          <option value="lowest">Lowest rated</option>
        </select>
      </div>

      <ul aria-label="Rating history" className="space-y-4">
        {data.entries.map((entry) => (
          <HistoryRow
            key={entry.mealId}
            entry={entry}
            expanded={expanded.has(entry.mealId)}
            menuOpen={menuFor === entry.mealId}
            confirming={confirmFor === entry.mealId}
            busy={busyIds.has(entry.mealId)}
            onToggleMenu={() => setMenuFor((cur) => (cur === entry.mealId ? null : entry.mealId))}
            onToggleFavorite={() => {
              setMenuFor(null);
              send(entry.mealId, `/api/favorites/${entry.mealId}`, entry.isFavorite ? "DELETE" : "PUT");
            }}
            onToggleExpanded={() => {
              setMenuFor(null);
              toggleExpanded(entry.mealId);
            }}
            onAskDelete={() => {
              setMenuFor(null);
              setConfirmFor(entry.mealId);
            }}
            onConfirmDelete={async () => {
              if (await send(entry.mealId, `/api/ratings/${entry.mealId}`, "DELETE")) onRatingDeleted?.();
            }}
            onCancelDelete={() => setConfirmFor(null)}
          />
        ))}
      </ul>

      {totalPages > 1 && (
        <nav aria-label="History pages" className="flex items-center justify-between gap-3">
          <button type="button" className={buttonClass} disabled={page === 0} onClick={() => setPage(page - 1)}>
            Previous
          </button>
          <span className="text-sm text-ink-soft">
            Page {page + 1} of {totalPages}
          </span>
          <button type="button" className={buttonClass} disabled={page + 1 >= totalPages} onClick={() => setPage(page + 1)}>
            Next
          </button>
        </nav>
      )}
    </div>
  );
}

export default RatingHistory;
