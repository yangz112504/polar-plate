'use client';

import { Lock } from "lucide-react";
import { useCallback, useEffect, useState } from "react";
import { toast } from "react-toastify";
import ConfirmPrompt from "@/components/shared/ConfirmPrompt";
import NoteForm from "@/components/ratings/NoteForm";
import RatedMeal, { formatDay } from "@/components/ratings/RatedMeal";
import RatingActions from "@/components/ratings/RatingActions";
import RatingComments from "@/components/comments/RatingComments";
import RatingGroup from "@/components/ratings/RatingGroup";
import { authFetch } from "@/lib/authFetch";
import { groupByDay } from "@/lib/groupByDay";
import { parseHistory, type HistoryEntry, type HistoryPage } from "@/lib/parseHistory";

/** Ratings per page. */
export const PAGE_SIZE = 20;

/** Error toasts stay 4 seconds (the app default is shorter) so a message like "remove one first" can be read. */
const ERROR_TOAST = { autoClose: 4000 };

type Sort = "newest" | "oldest" | "highest" | "lowest";

interface HistoryRowProps {
  entry: HistoryEntry;
  /** False under a day heading, which already says the date. */
  showDate: boolean;
  /** True when the whole menu is shown instead of just the main dishes. */
  expanded: boolean;
  /** True while the "delete this rating?" question is showing. */
  confirming: boolean;
  /** True while a request for this row is in flight. */
  busy: boolean;
  onToggleFavorite: () => void;
  onToggleExpanded: () => void;
  onAskDelete: () => void;
  onConfirmDelete: () => void;
  onCancelDelete: () => void;
  /** Called with the note the server stored (null = removed). */
  onNoteSaved: (note: string | null) => void;
  /** Called with an update function when the number of comments changed. */
  onCommentCount: (update: (count: number) => number) => void;
}

/**
 * Says what else is deleted together with a rating, for the delete question.
 * @param entry The rating.
 * @returns e.g. " Your note and 2 comments will be deleted too.", or "" when there is nothing.
 */
function alsoDeleted({ note, commentCount }: HistoryEntry): string {
  const parts = [note && "Your note", commentCount > 0 && `${commentCount} ${commentCount === 1 ? "comment" : "comments"}`].filter(Boolean);
  return parts.length > 0 ? ` ${parts.join(" and ")} will be deleted too.` : "";
}

/**
 * One rated meal (`RatedMeal`) with the owner's 3-dot menu: pin to favorites, view full menu,
 * add or edit the private note, delete rating; and its comments at the bottom. The note is drawn here and not in `RatedMeal`, because profiles
 * use that one too.
 */
function HistoryRow(props: HistoryRowProps) {
  const { entry, showDate, expanded, confirming, busy } = props;
  const name = `${entry.hall} ${entry.mealType}`;
  const [editingNote, setEditingNote] = useState(false);

  const actions = (
    <RatingActions
      entry={entry}
      expanded={expanded}
      // Off while writing a note: pinning moves the card to another section, which would lose the text.
      disabled={busy || editingNote}
      onToggleExpanded={props.onToggleExpanded}
      onToggleFavorite={props.onToggleFavorite}
      onEditNote={() => {
        props.onCancelDelete(); // one open question per card
        setEditingNote(true);
      }}
      onAskDelete={props.onAskDelete}
    />
  );

  return (
    <RatedMeal entry={entry} showDate={showDate} expanded={expanded} actions={actions}>
      {editingNote ? (
        <NoteForm
          mealId={entry.mealId}
          currentNote={entry.note ?? null}
          onSaved={(note) => {
            setEditingNote(false);
            props.onNoteSaved(note);
          }}
          onCancel={() => setEditingNote(false)}
        />
      ) : (
        entry.note && (
          <div className="mt-4 rounded-md border border-line bg-panel p-3">
            <p className="flex items-center gap-1.5 text-xs text-ink-soft">
              <Lock aria-hidden="true" className="h-3.5 w-3.5" />
              Only you can see this
            </p>
            <p className="mt-1 whitespace-pre-wrap break-words text-[15px] text-ink">{entry.note}</p>
          </div>
        )
      )}
      {confirming && (
        <div className="mt-4">
          <ConfirmPrompt label="Confirm delete rating" busy={busy} onConfirm={props.onConfirmDelete} onCancel={props.onCancelDelete}>
            Delete your rating for {name}? Its average will change.{alsoDeleted(entry)}
          </ConfirmPrompt>
        </div>
      )}
      <RatingComments entry={entry} count={entry.commentCount} onCount={props.onCommentCount} />
    </RatedMeal>
  );
}

/**
 * The user's rating history: sortable, 20 per page. Favorites (max 3) come first from the server, so they
 * appear only on page 1, under their own heading. Sorted by date, the rest is grouped by day. Each row has a 3-dot menu: pin/unpin a favorite, view the full menu, write a
 * private note, delete the rating. After any change the page is simply re-fetched, so what is shown always matches the server.
 * Side effects: GET /api/users/me/history on mount and whenever sort, page or a change requires it;
 * PUT/DELETE /api/favorites/:mealId and DELETE /api/ratings/:mealId; error toasts with the server's message.
 * @param onRatingDeleted Called after a rating was deleted on the server (not on failure, not for
 *        favorites), so the page can refresh what depends on ratings, like the streak card.
 */
function RatingHistory({ onRatingDeleted }: { onRatingDeleted?: () => void } = {}) {
  const frontEndUrl = process.env.NEXT_PUBLIC_FRONTEND_URL;
  const [sort, setSort] = useState<Sort>("newest");
  const [page, setPage] = useState(0);
  // `sort` and `page` say what these entries are. They lag behind the ones just picked until the answer arrives.
  const [data, setData] = useState<(HistoryPage & { sort: Sort; page: number }) | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [reloadKey, setReloadKey] = useState(0); // bumped to re-fetch after a change
  const [expanded, setExpanded] = useState<Set<string>>(new Set());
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
          setData({ ...parsed, sort, page });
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

  /**
   * Changes one rating on the screen, without asking the server.
   * @param mealId The rated meal.
   * @param change Returns the fields to replace.
   */
  const patchEntry = (mealId: string, change: (entry: HistoryEntry) => Partial<HistoryEntry>) =>
    setData((d) => d && { ...d, entries: d.entries.map((e) => (e.mealId === mealId ? { ...e, ...change(e) } : e)) });

  /**
   * Shows a just-saved note at once, then re-fetches like every other change. The re-fetch also replaces a load
   * that was already under way and could still bring the old note.
   * @param mealId The rated meal.
   * @param note What the server stored (null = removed).
   */
  const noteSaved = (mealId: string, note: string | null) => {
    patchEntry(mealId, () => ({ note }));
    setReloadKey((k) => k + 1);
  };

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

  // After a failed load the old rows may belong to another page or order than the controls say. Then they are
  // hidden; if only a refresh of the same page failed, they stay.
  const rowsMatch = data.sort === sort && data.page === page;
  const favorites = data.entries.filter((e) => e.isFavorite);
  const others = data.entries.filter((e) => !e.isFavorite);
  /**
   * One rating with its menu and delete question.
   * @param entry The rating.
   * @param showDate False under a day heading.
   */
  const row = (entry: HistoryEntry, showDate: boolean) => (
    <HistoryRow
      key={entry.mealId}
      entry={entry}
      showDate={showDate}
      expanded={expanded.has(entry.mealId)}
      confirming={confirmFor === entry.mealId}
      busy={busyIds.has(entry.mealId)}
      onToggleFavorite={() => send(entry.mealId, `/api/favorites/${entry.mealId}`, entry.isFavorite ? "DELETE" : "PUT")}
      onToggleExpanded={() => toggleExpanded(entry.mealId)}
      onNoteSaved={(note) => noteSaved(entry.mealId, note)}
      onCommentCount={(update) => patchEntry(entry.mealId, (e) => ({ commentCount: update(e.commentCount) }))}
      onAskDelete={() => setConfirmFor(entry.mealId)}
      onConfirmDelete={async () => {
        if (await send(entry.mealId, `/api/ratings/${entry.mealId}`, "DELETE")) onRatingDeleted?.();
      }}
      onCancelDelete={() => setConfirmFor((open) => (open === entry.mealId ? null : open))}
    />
  );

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

      {loadFailed && (
        <div role="alert" className="space-y-3 rounded-md border border-red-200 bg-red-100 p-3 text-sm text-red-700">
          <p>Could not load these ratings.</p>
          <button type="button" className={buttonClass} onClick={() => setReloadKey((k) => k + 1)}>
            Try again
          </button>
        </div>
      )}

      {/* Only the date sorts keep a day's meals together; sorted by rating, a day would come up again and again. */}
      {(!loadFailed || rowsMatch) && <section aria-label="Rating history" className="space-y-8">
        {favorites.length > 0 && (
          <RatingGroup title="Favorites" level={2}>
            {favorites.map((e) => row(e, true))}
          </RatingGroup>
        )}
        {data.sort === "newest" || data.sort === "oldest" ? (
          groupByDay(others).map(({ day, entries }) => (
            <RatingGroup key={day} title={formatDay(day, "long")} level={2}>
              {entries.map((e) => row(e, false))}
            </RatingGroup>
          ))
        ) : favorites.length > 0 && others.length > 0 ? (
          <RatingGroup title="Other ratings" level={2}>
            {others.map((e) => row(e, true))}
          </RatingGroup>
        ) : (
          <ul className="space-y-4">{others.map((e) => row(e, true))}</ul>
        )}
      </section>}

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
