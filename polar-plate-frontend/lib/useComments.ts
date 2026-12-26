"use client";

import { useCallback, useEffect, useRef, useState, type Dispatch, type SetStateAction } from "react";
import { authFetch } from "@/lib/authFetch";

/** A vote: 1 (up), -1 (down) or 0 (none). */
export type Vote = -1 | 0 | 1;

/** One comment as the API returns it (GET /api/comments/:hall/:meal). */
export type CommentItem = {
  id: string;
  /** The top comment this replies to; null for a top comment. */
  parentId: string | null;
  body: string;
  createdAt: string;
  author: { id: string; username: string };
  /** The people tagged in `body`. Missing if an older server answered; then no tag is a link. */
  mentions?: { id: string; username: string }[];
  upvotes: number;
  downvotes: number;
  myVote: Vote;
  isMine: boolean;
  /** Replies, oldest first. Always empty on a reply: threads are one level deep. */
  replies: CommentItem[];
};

/** Everything the comment views need: the list, its loading state, and the actions. */
export type CommentThread = {
  /** Top comments, newest first, each holding its replies. */
  comments: CommentItem[];
  /** How many comments are loaded, replies included. */
  count: number;
  /** True until the first answer for the current hall and meal arrives. */
  loading: boolean;
  /** True if the list could not be loaded. */
  loadFailed: boolean;
  /** The last failed action's message (post, vote or delete), shown as an alert; null when none. */
  error: string | null;
  /** Posts a comment, or a reply to `parentId`; resolves true if it was saved (so the box can be cleared). */
  post: (body: string, parentId?: string) => Promise<boolean>;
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
export async function messageOf(res: Response, fallback: string): Promise<string> {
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
 * Finds a comment by id among the top comments and their replies.
 * @param list Top comments with their replies.
 * @param id The comment to look for.
 * @returns The comment, or undefined if it isn't in the list.
 */
export function findComment(list: CommentItem[], id: string): CommentItem | undefined {
  return list.flatMap((c) => [c, ...c.replies]).find((c) => c.id === id);
}

/**
 * Returns a copy of the list with one comment (top comment or reply) changed.
 * @param list Top comments with their replies.
 * @param id The comment to change; if it isn't there the list comes back with the same content.
 * @param change Returns the new version of that comment.
 */
function updateComment(list: CommentItem[], id: string, change: (c: CommentItem) => CommentItem): CommentItem[] {
  return list.map((c) => (c.id === id ? change(c) : { ...c, replies: c.replies.map((r) => (r.id === id ? change(r) : r)) }));
}

/** What `useCommentActions` gives the hook that loads the list. */
type CommentActions = Omit<CommentThread, "loading" | "loadFailed"> & {
  setComments: Dispatch<SetStateAction<CommentItem[]>>;
  setError: Dispatch<SetStateAction<string | null>>;
};

/**
 * Holds a list of comments and everything a user can do with it: post, delete and vote. It does not load
 * the list; `useComments` (a meal's comments) and `useMessageThread` (one thread) each do that their own way.
 *
 * A post whose answer arrives after the user moved on to another list is saved but not shown (a
 * *stale response*).
 *
 * Votes follow the toggle rules: pressing your current vote removes it (DELETE), anything else sets it
 * (PUT {value}). The client sends the state it wants rather than "toggle", so a repeated request can't
 * undo itself. The counts change at once (optimistic update), then take the server's numbers; on
 * failure they roll back and `error` is set. Only one vote request per comment runs at a time (a
 * per-comment lock, like Go's `Mutex.TryLock`): a press while one is in flight is dropped, so two
 * answers for the same comment can never arrive out of order.
 * @param hall Dining hall that new comments go to.
 * @param meal Meal that new comments go to.
 * @param key Identifies the list on screen; it must change whenever a different list is shown.
 * @returns The list, its actions, and the setters the loading hook needs.
 */
export function useCommentActions(hall: string, meal: string, key: string): CommentActions {
  const [comments, setComments] = useState<CommentItem[]>([]);
  const [error, setError] = useState<string | null>(null);
  const frontEndUrl = process.env.NEXT_PUBLIC_FRONTEND_URL;
  // The latest list, readable inside the async actions without making them depend on `comments`.
  // Synced after each render (writing a ref during render is discouraged); clicks always come after that.
  const commentsRef = useRef(comments);
  // Which list is on screen. A post remembers the key it was sent for and only adds its answer if this
  // still matches when the answer arrives. A ref, not state: it must be the value *now*, while the post's
  // own closure only knows the value from when the post started.
  const shownKeyRef = useRef(key);
  useEffect(() => {
    commentsRef.current = comments;
    shownKeyRef.current = key;
  });
  // The vote lock table: ids with a vote in flight. The ref is the lock itself (checked and set in the same
  // synchronous step, so two presses can't both get in); the state copy only re-renders the buttons.
  const votingRef = useRef(new Set<string>());
  const [votePending, setVotePending] = useState<ReadonlySet<string>>(new Set());

  const post = useCallback(
    async (body: string, parentId?: string): Promise<boolean> => {
      const postedFor = key; // the list on screen when the user pressed Post
      setError(null);
      try {
        const res = await authFetch(`${frontEndUrl}/api/comments`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ hall, meal, body, parentId }), // JSON drops parentId when undefined
        });
        if (!res.ok) {
          setError(await messageOf(res, "Couldn't post your comment."));
          return false;
        }
        const answer: CommentItem = await res.json();
        const created = { ...answer, replies: answer.replies ?? [] };
        // Saved either way, but only shown if the user is still looking at the meal it was posted to.
        // Otherwise it would appear under the wrong hall; it shows up when they come back (refetch).
        if (shownKeyRef.current === postedFor) {
          setComments((list) =>
            // The server says which thread a reply landed in (replying to a reply joins its top comment).
            created.parentId
              ? updateComment(list, created.parentId, (c) => ({ ...c, replies: [...c.replies, created] })) // oldest first
              : [created, ...list], // newest first
          );
        }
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
        setComments((list) =>
          list.filter((c) => c.id !== id).map((c) => ({ ...c, replies: c.replies.filter((r) => r.id !== id) })),
        );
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
      const before = findComment(commentsRef.current, id);
      if (!before) return;
      // TryLock: if this comment's vote is already being saved, drop the press. Checking and taking the
      // lock happen in one synchronous step (JS runs one event at a time), so two presses can't both pass.
      if (votingRef.current.has(id)) return;
      votingRef.current.add(id);
      setVotePending(new Set(votingRef.current));
      // Toggle rules: the same icon again removes the vote; otherwise the pressed vote is set.
      const next: Vote = before.myVote === pressed ? 0 : pressed;
      setError(null);
      setComments((list) => updateComment(list, id, (c) => withVote(c, next)));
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
        setComments((list) => updateComment(list, id, (c) => ({ ...c, ...summary })));
      } catch (err) {
        console.error("Error voting:", err instanceof Error ? err.message : err);
        // Roll back to exactly what was shown before the press.
        setComments((list) => updateComment(list, id, (c) => ({ ...c, upvotes: before.upvotes, downvotes: before.downvotes, myVote: before.myVote })));
        setError("Couldn't save your vote. Try again.");
      } finally {
        // Unlock on success and on failure alike (like `defer mu.Unlock()` in Go).
        votingRef.current.delete(id);
        setVotePending(new Set(votingRef.current));
      }
    },
    [frontEndUrl],
  );

  const count = comments.reduce((total, c) => total + 1 + c.replies.length, 0);
  return { comments, count, error, post, remove, vote, votePending, setComments, setError };
}

/**
 * Loads and manages the comments of today's meal for one hall (SystemDesign.md #39). The dashboard calls
 * it (not the sheet), so the comment count on the button is known before the sheet is opened.
 *
 * The list belongs to one (day, hall, meal). It refetches whenever any of them changes: the day matters
 * because at midnight hall and meal can stay the same (Brunch → Brunch) while the meal is a new one.
 * Answers that arrive for a (day, hall, meal) the user has already left are ignored. A comment posted while
 * the list is still loading is kept when the list arrives (SystemDesign.md #58).
 * @param hall Dining hall, e.g. "Thorne".
 * @param meal Meal name, e.g. "Lunch".
 * @param day The server's day (`schedule.date`, e.g. "2026-11-12"); nothing loads until it is known.
 *            Only used to know when to refetch: the server always picks the day itself.
 * @returns The comment thread (see `CommentThread`).
 */
export function useComments(hall: string, meal: string, day: string | undefined): CommentThread {
  const [loading, setLoading] = useState(true);
  const [loadFailed, setLoadFailed] = useState(false);
  const frontEndUrl = process.env.NEXT_PUBLIC_FRONTEND_URL;
  const { setComments, setError, ...actions } = useCommentActions(hall, meal, `${day}/${hall}/${meal}`);

  useEffect(() => {
    let cancelled = false;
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
        if (!cancelled) {
          const loaded: CommentItem[] = Array.isArray(data?.comments) ? data.comments : [];
          // An older server sends no `replies`; treat that as none.
          const older = loaded.map((c) => ({ ...c, replies: c.replies ?? [] }));
          // Merge, don't replace: a comment posted while this was loading is already on screen, but the server
          // may have read the list before it was saved. It is newer than the whole list, so it stays on top.
          const loadedIds = new Set(older.map((c) => c.id));
          setComments((shown) => [...shown.filter((c) => !loadedIds.has(c.id)), ...older]);
        }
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
  }, [day, hall, meal, frontEndUrl, setComments, setError]);

  return { ...actions, loading, loadFailed };
}
