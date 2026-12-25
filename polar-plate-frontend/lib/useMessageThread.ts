import { useEffect, useRef, useState } from "react";
import { authFetch } from "@/lib/authFetch";
import { parseEntry, type HistoryEntry } from "@/lib/parseHistory";
import type { MenuCategory } from "@/lib/parseMenu";
import { messageOf, useCommentActions, type CommentItem, type CommentThread } from "@/lib/useComments";

/** What a message about a comment on a rating opens. The comments load separately (`useRatingComments`). */
export type RatedInfo = {
  owner: { id: string; username: string; isMe: boolean };
  entry: HistoryEntry;
  /** The comment the message is about. */
  highlightId: string;
};

/** What the server says about a message's conversation, besides the comments (GET /api/messages/:id/thread). */
export type MessageInfo = {
  /** `items` is the saved menu, or null if none was saved. */
  meal: { date: string; hall: string; meal: string; items: MenuCategory[] | null };
  /** False once the meal's day is over. */
  canReply: boolean;
  /** The comment the message is about. */
  highlightId: string;
};

/**
 * Loads the conversation a message is about and marks the message as read once it has loaded.
 * @param messageId The message to open.
 * @param onRead Called after the server saved it as read, so the page can refresh the unread badge.
 * @returns `status` ("missing" covers deleted ones and those hidden by an unfriend). Once loaded, either `rated`
 * (a comment on a rating) or `info` (a campus comment) is set; for the latter, `thread` is the conversation as a
 * `CommentThread`, so the normal comment components can show it.
 * Side effects: GET the thread, then PUT read. If only the PUT fails, the message stays unread and the
 * conversation is shown anyway.
 */
export function useMessageThread(messageId: string, onRead: () => void) {
  const [status, setStatus] = useState<"loading" | "ready" | "missing" | "failed">("loading");
  const [info, setInfo] = useState<MessageInfo | null>(null);
  const [rated, setRated] = useState<RatedInfo | null>(null);
  const frontEndUrl = process.env.NEXT_PUBLIC_FRONTEND_URL;
  const { setComments, setError, ...actions } = useCommentActions(info?.meal.hall ?? "", info?.meal.meal ?? "", messageId);
  // Kept in a ref so that a parent passing a new function on every render doesn't reload the thread.
  const onReadRef = useRef(onRead);
  useEffect(() => {
    onReadRef.current = onRead;
  });

  useEffect(() => {
    let cancelled = false;
    const url = `${frontEndUrl}/api/messages/${encodeURIComponent(messageId)}`;
    setStatus("loading");
    setInfo(null);
    setRated(null);
    setError(null);
    setComments([]);

    /** Saves the message as read; a failure is only logged. */
    async function markRead() {
      try {
        const res = await authFetch(`${url}/read`, { method: "PUT" });
        if (!res.ok) throw new Error(await messageOf(res, `HTTP ${res.status}`));
        if (!cancelled) onReadRef.current();
      } catch (err) {
        console.error("Error marking message as read:", err instanceof Error ? err.message : err);
      }
    }

    /** Loads the conversation, then marks the message as read. */
    async function load() {
      try {
        const res = await authFetch(`${url}/thread`);
        if (cancelled) return;
        // 400 = the id in the address isn't a valid one; for the user that is the same as "missing".
        if (res.status === 404 || res.status === 400) {
          setStatus("missing");
          return;
        }
        if (!res.ok) throw new Error(await messageOf(res, `HTTP ${res.status}`));
        const data: (MessageInfo & { comment: CommentItem; rating?: undefined }) | { highlightId: string; rating: Pick<RatedInfo, "owner" | "entry"> } = await res.json();
        if (cancelled) return;
        if (data.rating) {
          const entry = parseEntry(data.rating.entry);
          if (!entry) throw new Error("Malformed rating");
          setRated({ owner: data.rating.owner, entry, highlightId: data.highlightId });
        } else {
          setInfo({ meal: data.meal, canReply: data.canReply, highlightId: data.highlightId });
          setComments([data.comment]);
        }
        setStatus("ready");
      } catch (err) {
        console.error("Error loading conversation:", err instanceof Error ? err.message : err);
        if (!cancelled) setStatus("failed");
        return;
      }
      await markRead();
    }
    load();
    return () => {
      cancelled = true;
    };
  }, [messageId, frontEndUrl, setComments, setError]);

  const thread: CommentThread = { ...actions, loading: status === "loading", loadFailed: status === "failed" };
  return { status, info, rated, thread };
}
