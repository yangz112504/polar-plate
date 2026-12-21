"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { authFetch } from "@/lib/authFetch";

/** A vote: 1 (up), -1 (down) or 0 (none). */
export type Vote = -1 | 0 | 1;

/** One comment as the API returns it (GET /api/comments/:hall/:meal). */
export type CommentItem = {
  id: string;
  body: string;
  createdAt: string;
  author: { id: string; username: string };
  upvotes: number;
  downvotes: number;
  myVote: Vote;
  isMine: boolean;
};

/** Everything the comment views need: the list, its loading state, and the actions. */
export type CommentThread = {
  comments: CommentItem[];
  /** True until the first answer for the current hall and meal arrives. */
  loading: boolean;
  /** True if the list could not be loaded. */
  loadFailed: boolean;
  /** The last failed action's message (post, vote or delete), shown as an alert; null when none. */
  error: string | null;
  /** Posts a comment; resolves true if it was saved (so the box can be cleared). */
  post: (body: string) => Promise<boolean>;
  /** Deletes one of the caller's own comments; resolves true if it was deleted. */
  remove: (id: string) => Promise<boolean>;
  /** Handles a press on 👍 (1) or 👎 (-1), following the toggle rules below. */
  vote: (id: string, pressed: 1 | -1) => Promise<void>;
  /** Ids of comments whose vote is being saved right now; their vote buttons are locked until it finishes. */
  votePending: ReadonlySet<string>;
};

/**
 * Reads an error message from a failed response, falling back to `fallback` when the body has none.
 * @param res The failed response.
 * @param fallback Message to use if the body isn't JSON or has no `message`.
 */
async function messageOf(res: Response, fallback: string): Promise<string> {
  try {
    const data = await res.json();
    return typeof data?.message === "string" ? data.message : fallback;
  } catch {
    return fallback;
  }
}

/**
 * Applies a vote change to a comment's counts locally: takes back the old vote, adds the new one.
 * Used for the optimistic update, before the server has answered.
 * @param c The comment as shown now.
 * @param next The vote the user now wants.
 * @returns A copy of the comment with the new counts and `myVote`.
 */
function withVote(c: CommentItem, next: Vote): CommentItem {
  const upvotes = c.upvotes - (c.myVote === 1 ? 1 : 0) + (next === 1 ? 1 : 0);
  const downvotes = c.downvotes - (c.myVote === -1 ? 1 : 0) + (next === -1 ? 1 : 0);
  return { ...c, upvotes, downvotes, myVote: next };
}

/**
 * Loads and manages the comments of today's meal for one hall (SystemDesign.md #39). The dashboard calls
 * it (not the sheet), so the comment count on the button is known before the sheet is opened.
 *
 * The list belongs to one (day, hall, meal). It refetches whenever any of them changes: the day matters
 * because at midnight hall and meal can stay the same (Brunch → Brunch) while the meal is a new one.
 * Answers that arrive for a (day, hall, meal) the user has already left are ignored, both for loading
 * and for posting (a *stale response*).
 *
 * Votes follow the toggle rules: pressing your current vote removes it (DELETE), anything else sets it
 * (PUT {value}). The client sends the state it wants rather than "toggle", so a repeated request can't
 * undo itself. The counts change at once (optimistic update), then take the server's numbers; on
 * failure they roll back and `error` is set. Only one vote request per comment runs at a time (a
 * per-comment lock, like Go's `Mutex.TryLock`): a press while one is in flight is dropped, so two
 * answers for the same comment can never arrive out of order.
 * @param hall Dining hall, e.g. "Thorne".
 * @param meal Meal name, e.g. "Lunch".
 * @param day The server's day (`schedule.date`, e.g. "2026-11-12"); nothing loads until it is known.
 *            Only used to know when to refetch: the server always picks the day itself.
 * @returns The comment thread (see `CommentThread`).
 */
export function useComments(hall: string, meal: string, day: string | undefined): CommentThread {
  const [comments, setComments] = useState<CommentItem[]>([]);
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const frontEndUrl = process.env.NEXT_PUBLIC_FRONTEND_URL;
  // The latest list, readable inside the async actions without making them depend on `comments`.
  // Synced after each render (writing a ref during render is discouraged); clicks always come after that.
  const commentsRef = useRef(comments);
  useEffect(() => {
    commentsRef.current = comments;
  });
  // Which (day, hall, meal) the list on screen belongs to. A post remembers the key it was sent for and
  // only adds its answer if this still matches when the answer arrives. A ref, not state: it must be the
  // value *now*, while the post's own closure only knows the value from when the post started.
  const key = `${day}/${hall}/${meal}`;
  const shownKeyRef = useRef(key);
  // The vote lock table: ids with a vote in flight. The ref is the lock itself (checked and set in the same
  // synchronous step, so two presses can't both get in); the state copy only re-renders the buttons.
  const votingRef = useRef(new Set<string>());
  const [votePending, setVotePending] = useState<ReadonlySet<string>>(new Set());

  useEffect(() => {
    let cancelled = false;
    shownKeyRef.current = `${day}/${hall}/${meal}`;
    setLoading(true);
    setLoadFailed(false);
    setError(null);
    // Clear right away so the previous hall's comments are never shown under the new one.
    setComments([]);
    async function load() {
      try {
        const res = await authFetch(`${frontEndUrl}/api/comments/${encodeURIComponent(hall)}/${encodeURIComponent(meal)}`);
        if (!res.ok) throw new Error(await messageOf(res, `HTTP ${res.status}`));
        const data = await res.json();
        if (!cancelled) setComments(Array.isArray(data?.comments) ? data.comments : []);
      } catch (err) {
        console.error("Error fetching comments:", err instanceof Error ? err.message : err);
        if (!cancelled) setLoadFailed(true);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    if (day && hall && meal) load();
    return () => {
      cancelled = true;
    };
  }, [day, hall, meal, frontEndUrl]);

  const post = useCallback(
    async (body: string): Promise<boolean> => {
      const postedFor = key; // the (day, hall, meal) on screen when the user pressed Post
      setError(null);
      try {
        const res = await authFetch(`${frontEndUrl}/api/comments`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ hall, meal, body }),
        });
        if (!res.ok) {
          setError(await messageOf(res, "Couldn't post your comment."));
          return false;
        }
        const created: CommentItem = await res.json();
        // Saved either way, but only shown if the user is still looking at the meal it was posted to.
        // Otherwise it would appear under the wrong hall; it shows up when they come back (refetch).
        if (shownKeyRef.current === postedFor) setComments((list) => [created, ...list]); // newest first
        return true;
      } catch (err) {
        console.error("Error posting comment:", err);
        setError("Couldn't post your comment.");
        return false;
      }
    },
    [frontEndUrl, hall, meal, key],
  );

  const remove = useCallback(
    async (id: string): Promise<boolean> => {
      setError(null);
      try {
        const res = await authFetch(`${frontEndUrl}/api/comments/${encodeURIComponent(id)}`, { method: "DELETE" });
        if (!res.ok) {
          setError(await messageOf(res, "Couldn't delete your comment."));
          return false;
        }
        setComments((list) => list.filter((c) => c.id !== id));
        return true;
      } catch (err) {
        console.error("Error deleting comment:", err);
        setError("Couldn't delete your comment.");
        return false;
      }
    },
    [frontEndUrl],
  );

  const vote = useCallback(
    async (id: string, pressed: 1 | -1): Promise<void> => {
      const before = commentsRef.current.find((c) => c.id === id);
      if (!before) return;
      // TryLock: if this comment's vote is already being saved, drop the press. Checking and taking the
      // lock happen in one synchronous step (JS runs one event at a time), so two presses can't both pass.
      if (votingRef.current.has(id)) return;
      votingRef.current.add(id);
      setVotePending(new Set(votingRef.current));
      // Toggle rules: the same icon again removes the vote; otherwise the pressed vote is set.
      const next: Vote = before.myVote === pressed ? 0 : pressed;
      setError(null);
      setComments((list) => list.map((c) => (c.id === id ? withVote(c, next) : c)));
      const url = `${frontEndUrl}/api/comments/${encodeURIComponent(id)}/vote`;
      try {
        const res =
          next === 0
            ? await authFetch(url, { method: "DELETE" })
            : await authFetch(url, {
                method: "PUT",
                headers: { "Content-Type": "application/json" },
                body: JSON.stringify({ value: next }),
              });
        if (!res.ok) throw new Error(await messageOf(res, `HTTP ${res.status}`));
        // The server's numbers include other people's votes made meanwhile, so they replace our guess.
        const summary: Pick<CommentItem, "upvotes" | "downvotes" | "myVote"> = await res.json();
        setComments((list) => list.map((c) => (c.id === id ? { ...c, ...summary } : c)));
      } catch (err) {
        console.error("Error voting:", err instanceof Error ? err.message : err);
        // Roll back to exactly what was shown before the press.
        setComments((list) => list.map((c) => (c.id === id ? { ...c, upvotes: before.upvotes, downvotes: before.downvotes, myVote: before.myVote } : c)));
        setError("Couldn't save your vote. Try again.");
      } finally {
        // Unlock on success and on failure alike (like `defer mu.Unlock()` in Go).
        votingRef.current.delete(id);
        setVotePending(new Set(votingRef.current));
      }
    },
    [frontEndUrl],
  );

  return { comments, loading, loadFailed, error, post, remove, vote, votePending };
}
