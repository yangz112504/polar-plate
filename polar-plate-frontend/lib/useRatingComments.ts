import { useCallback, useEffect, useRef, useState } from "react";
import { z } from "zod";
import { authFetch } from "@/lib/authFetch";
import { messageOf } from "@/lib/useComments";

const commentSchema = z.object({
  id: z.string(),
  /** The top comment this replies to; null for a top comment. */
  parentId: z.string().nullable(),
  body: z.string(),
  createdAt: z.string(),
  author: z.object({ id: z.string(), username: z.string() }),
  isMine: z.boolean(),
  /** Decided by the server: your own comment, or any comment on your own rating. */
  canDelete: z.boolean(),
});
const personSchema = z.object({ id: z.string(), username: z.string(), isMe: z.boolean() });
/** One comment on a rating, as the API returns it. Replies, oldest first, are always empty on a reply. */
export type RatingComment = z.infer<typeof commentSchema> & { replies: RatingComment[] };
/** Someone who can read the thread, and so can be tagged in it. */
export type Reader = z.infer<typeof personSchema>;

/** The most comments, and replies per comment, the server sends (backend `LIST_LIMIT` and `REPLY_LIMIT`). */
const LIST_LIMIT = 100;
const REPLY_LIMIT = 50;
const GENERIC_ERROR = "Something went wrong. Please try again.";

/** What the thread needs: the comments, how loading went, and the actions. */
export type RatingCommentThread = {
  /** Top comments, oldest first, each holding its replies. */
  comments: RatingComment[];
  /** Everyone who can read the thread, the viewer included. */
  people: Reader[];
  status: "loading" | "ready" | "failed";
  /** The message of the last failed request (load, post or delete); null when none. */
  error: string | null;
  /** Repeats a failed load. */
  retry: () => void;
  /** Posts a comment, or a reply to `parentId`; resolves true if it was saved (so the box can be cleared). */
  post: (body: string, parentId?: string) => Promise<boolean>;
  /** Deletes a comment and its replies; resolves true if it was deleted. */
  remove: (id: string) => Promise<boolean>;
};

/**
 * Reads a list out of a response. A malformed item is dropped and the good ones are kept.
 * @param data The list as it arrived (untrusted).
 * @param parse Checks one item; null if it is malformed.
 */
function parseList<T>(data: unknown, parse: (item: unknown) => T | null): T[] {
  if (!Array.isArray(data)) return [];
  return data.flatMap((item) => {
    const parsed = parse(item);
    return parsed === null ? [] : [parsed];
  });
}

/** Checks one comment and its replies; null if the comment itself is malformed. */
function parseComment(data: unknown): RatingComment | null {
  const parsed = commentSchema.safeParse(data);
  if (!parsed.success) return null;
  return { ...parsed.data, replies: parseList((data as { replies?: unknown }).replies, parseComment) };
}

/** How many comments a thread counts for: the comment and its replies. */
const sizeOf = (comment: RatingComment) => 1 + comment.replies.length;

/**
 * Loads the comments on one rating and lets the user post and delete. Use it only while the thread is open,
 * because it loads as soon as it is mounted.
 * @param ratingId The rating. Must not change while mounted (remount instead).
 * @param onCount Called with how the rating's number of comments changed, as an update function like the one a
 *        state setter takes, so two changes at the same time are both counted.
 * Side effects: GET, POST and DELETE on /api/rating-comments.
 */
export function useRatingComments(ratingId: string, onCount: (update: (count: number) => number) => void): RatingCommentThread {
  const [comments, setComments] = useState<RatingComment[]>([]);
  const [people, setPeople] = useState<Reader[]>([]);
  const [status, setStatus] = useState<RatingCommentThread["status"]>("loading");
  const [error, setError] = useState<string | null>(null);
  const [attempt, setAttempt] = useState(0); // bumped to load again after a failure
  const frontEndUrl = process.env.NEXT_PUBLIC_FRONTEND_URL;

  // Parents pass a new function on every render. Kept in a ref, it doesn't make the effect below load again.
  const onCountRef = useRef(onCount);
  useEffect(() => {
    onCountRef.current = onCount;
  });

  useEffect(() => {
    let cancelled = false;
    async function load() {
      setStatus("loading");
      setError(null);
      try {
        const res = await authFetch(`${frontEndUrl}/api/rating-comments/${ratingId}`);
        const problem = res.ok ? null : await messageOf(res, "Couldn't load the comments.");
        const data = res.ok ? await res.json() : null;
        if (cancelled) return;
        setError(problem);
        setStatus(problem ? "failed" : "ready");
        if (problem) return;
        const loaded = parseList(data?.comments, parseComment);
        setComments(loaded);
        setPeople(parseList(data?.people, (p) => personSchema.safeParse(p).data ?? null));
        // A full list may be cut off, so then the number from the history is the better one.
        const complete = loaded.length < LIST_LIMIT && loaded.every((c) => c.replies.length < REPLY_LIMIT);
        if (complete) onCountRef.current(() => loaded.reduce((n, c) => n + sizeOf(c), 0));
      } catch (err) {
        console.error("Error loading comments:", err instanceof Error ? err.message : err);
        if (cancelled) return;
        setError("Couldn't load the comments.");
        setStatus("failed");
      }
    }
    load();
    return () => {
      cancelled = true;
    };
  }, [ratingId, attempt, frontEndUrl]);

  /**
   * Sends a post or delete. On failure puts the server's message in `error`.
   * @returns The successful response, or null.
   */
  const send = useCallback(async (path: string, init: RequestInit): Promise<Response | null> => {
    setError(null);
    try {
      const res = await authFetch(`${frontEndUrl}/api/rating-comments${path}`, init);
      if (res.ok) return res;
      setError(await messageOf(res, GENERIC_ERROR));
    } catch (err) {
      console.error("Comment request failed:", err instanceof Error ? err.message : err);
      setError(GENERIC_ERROR);
    }
    return null;
  }, [frontEndUrl]);

  const post = async (body: string, parentId?: string): Promise<boolean> => {
    const res = await send("", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ ratingId, body, parentId }),
    });
    if (!res) return false;
    const created = parseComment(await res.json().catch(() => null));
    if (created?.parentId) {
      setComments((list) => list.map((c) => (c.id === created.parentId ? { ...c, replies: [...c.replies, created] } : c)));
    } else if (created) setComments((list) => [...list, created]);
    onCountRef.current((n) => n + 1);
    return true;
  };

  const remove = async (id: string): Promise<boolean> => {
    if (!(await send(`/${id}`, { method: "DELETE" }))) return false;
    const top = comments.find((c) => c.id === id); // undefined for a reply
    setComments((list) => list.filter((c) => c.id !== id).map((c) => ({ ...c, replies: c.replies.filter((r) => r.id !== id) })));
    onCountRef.current((n) => Math.max(0, n - (top ? sizeOf(top) : 1)));
    return true;
  };

  return { comments, people, status, error, retry: () => setAttempt((a) => a + 1), post, remove };
}
