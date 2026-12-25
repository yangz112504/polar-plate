"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import FriendButton from "@/components/FriendButton";
import Avatar from "@/components/profile/Avatar";
import { authFetch } from "@/lib/authFetch";
import type { Person } from "@/lib/usePeopleSearch";

/**
 * The friend requests waiting for your answer, with Accept and Decline (SystemDesign.md #43). They are read
 * from the friendships themselves (*single source of truth*), so unlike replies and tags they never expire.
 * Renders nothing while loading and when there are none.
 * Side effects: GET /api/friends when it appears.
 * @param onAnswered Called after a request was accepted or declined on the server.
 * @param onLoaded Called once the list is on screen, with the server's time when it read it. Must be stable
 *        (e.g. a state setter): a new function would load the list again.
 */
function FriendRequests({ onAnswered, onLoaded }: { onAnswered: () => void; onLoaded: (asOf: string) => void }) {
  const [requests, setRequests] = useState<Person[]>([]);
  const [failed, setFailed] = useState(false);
  const frontEndUrl = process.env.NEXT_PUBLIC_FRONTEND_URL;

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const res = await authFetch(`${frontEndUrl}/api/friends`);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        if (cancelled) return;
        setRequests(data.incoming);
        onLoaded(data.asOf);
      } catch (err) {
        console.error("Error loading friend requests:", err instanceof Error ? err.message : err);
        if (!cancelled) setFailed(true);
      }
    }
    load();
    return () => {
      cancelled = true;
    };
  }, [frontEndUrl, onLoaded]);

  if (failed) return <p className="text-ink-soft">Couldn&apos;t load your friend requests.</p>;
  if (requests.length === 0) return null;
  return (
    <section aria-labelledby="requests-heading">
      <h2 id="requests-heading" className="mb-2.5 text-xl font-semibold text-brick">
        Friend requests ({requests.length})
      </h2>
      <ul className="grid gap-2.5">
        {requests.map((p) => (
          <li
            key={p.id}
            className="flex flex-wrap items-center gap-3 rounded-xl border border-line bg-white px-3 py-2.5 shadow-[0_1px_2px_rgba(35,31,32,0.08)]"
          >
            <Avatar person={p} className="h-9 w-9 text-lg" />
            {/* min-w-24: a long name wraps the buttons onto the next line instead of shrinking to nothing. */}
            <Link
              href={`/people/${p.id}`}
              className="flex min-h-11 min-w-24 flex-1 items-center font-semibold underline-offset-2 [overflow-wrap:anywhere] hover:underline
                         focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brick"
            >
              {p.username}
            </Link>
            <FriendButton
              person={p}
              relation="incoming"
              onChanged={() => {
                // From the latest list, because two answers can be on their way at once.
                setRequests((current) => current.filter((r) => r.id !== p.id));
                onAnswered();
              }}
            />
          </li>
        ))}
      </ul>
    </section>
  );
}

export default FriendRequests;
