import { useEffect, useState } from "react";
import { authFetch } from "@/lib/authFetch";
import { parseHistory, type HistoryEntry } from "@/lib/parseHistory";

/** Ratings fetched per request. */
const PAGE_SIZE = 20;

/** What has been loaded so far. `status` is about the latest request; earlier entries stay available. */
export type UserHistory = {
  entries: HistoryEntry[];
  total: number;
  status: "loading" | "ready" | "failed";
  hasMore: boolean;
  /** Fetches the next ratings, or repeats the request that failed. */
  loadMore: () => void;
  /** Forgets everything and loads the first ratings again, e.g. after becoming friends. */
  reload: () => void;
};

/**
 * Loads a user's rating history, newest first with favorites on top, and adds more on demand. The server
 * refuses it unless the user is you or a friend. The profile page asks before it knows which (SystemDesign.md #52),
 * so a refusal is expected: `status` becomes "failed", but it is not logged as an error.
 * @param userId Whose history. Must not change while mounted (remount instead), as entries are accumulated.
 * Side effects: GET /api/users/:userId/history.
 */
export function useUserHistory(userId: string): UserHistory {
  const [entries, setEntries] = useState<HistoryEntry[]>([]);
  const [total, setTotal] = useState(0);
  const [status, setStatus] = useState<UserHistory["status"]>("loading");
  // Which request to make. `attempt` only exists to run the same page again after a failure.
  const [request, setRequest] = useState({ page: 0, attempt: 0 });
  const frontEndUrl = process.env.NEXT_PUBLIC_FRONTEND_URL;

  useEffect(() => {
    let cancelled = false;
    async function load() {
      setStatus("loading");
      try {
        const res = await authFetch(`${frontEndUrl}/api/users/${userId}/history?limit=${PAGE_SIZE}&offset=${request.page * PAGE_SIZE}`);
        // 404 = not a friend, or no such user. 400 = the id in the address isn't a valid one.
        if (res.status === 404 || res.status === 400) {
          if (!cancelled) setStatus("failed");
          return;
        }
        const body = await res.json();
        if (!res.ok) throw new Error(body.message || `HTTP ${res.status}`);
        const next = parseHistory(body);
        if (cancelled) return;
        // A meal rated or deleted meanwhile shifts the pages, so the same entry can arrive twice.
        setEntries((prev) => [...prev, ...next.entries.filter((e) => !prev.some((p) => p.mealId === e.mealId))]);
        setTotal(next.total);
        setStatus("ready");
      } catch (err) {
        console.error("Error loading ratings:", err instanceof Error ? err.message : err);
        if (!cancelled) setStatus("failed");
      }
    }
    load();
    return () => {
      cancelled = true;
    };
  }, [userId, request, frontEndUrl]);

  return {
    entries,
    total,
    status,
    hasMore: (request.page + 1) * PAGE_SIZE < total,
    loadMore: () => setRequest((r) => (status === "failed" ? { ...r, attempt: r.attempt + 1 } : { page: r.page + 1, attempt: 0 })),
    reload: () => {
      setEntries([]);
      setTotal(0);
      setStatus("loading");
      // A new object, so the effect runs again even if page 0 was the latest request.
      setRequest({ page: 0, attempt: 0 });
    },
  };
}
