import { useEffect, useState } from "react";
import { authFetch } from "@/lib/authFetch";

/**
 * How many unread messages the user has. Checked when the page loads, when the user returns to the tab, and
 * when `refreshKey` changes; there is no polling. A failed check keeps the last known number.
 * @param refreshKey Change it to check again, e.g. after a message was read.
 * @returns The count (0 until known, or when logged out).
 * Side effects: GET /api/messages/unread-count; listeners for focus and visibility.
 */
export function useUnreadCount(refreshKey: number): number {
  const [count, setCount] = useState(0);
  const frontEndUrl = process.env.NEXT_PUBLIC_FRONTEND_URL;

  useEffect(() => {
    let cancelled = false;
    // Returning to a tab fires both events below, so only one request runs at a time.
    let inFlight = false;
    async function check() {
      if (inFlight || document.visibilityState === "hidden" || !localStorage.getItem("authToken")) return;
      inFlight = true;
      try {
        const res = await authFetch(`${frontEndUrl}/api/messages/unread-count`);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        if (!cancelled && typeof data?.count === "number") setCount(data.count);
      } catch (err) {
        console.error("Error checking messages:", err instanceof Error ? err.message : err);
      } finally {
        inFlight = false;
      }
    }
    check();
    document.addEventListener("visibilitychange", check);
    window.addEventListener("focus", check);
    return () => {
      cancelled = true;
      document.removeEventListener("visibilitychange", check);
      window.removeEventListener("focus", check);
    };
  }, [refreshKey, frontEndUrl]);

  return count;
}
