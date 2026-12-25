"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { formatShortDate } from "@/components/stats/format";
import { authFetch } from "@/lib/authFetch";
import { avatarColors, avatarLetter } from "@/lib/avatar";
import { relativeTime } from "@/lib/relativeTime";

/** One message as GET /api/messages returns it. */
type Message = {
  id: string;
  kind: "reply" | "mention";
  createdAt: string;
  read: boolean;
  body: string;
  from: { id: string; username: string };
  meal: { date: string; hall: string; meal: string };
};

/**
 * The lower part of the Notifications page: every reply to you and tag of you from the last 7 days, newest first. Each row links to its
 * conversation. Every row is a solid card; unread ones are white with a brick edge, bold text and an "Unread" label.
 * Side effects: GET /api/messages when it appears. The rows keep their look while the page is open, even after
 * the page has reported them as seen.
 * @param onLoaded Called once the list is on screen, with the server's time when it read it. Must be stable
 *        (e.g. a state setter): a new function would load the list again.
 */
function MessageList({ onLoaded }: { onLoaded?: (asOf: string) => void }) {
  // null until loaded.
  const [messages, setMessages] = useState<Message[] | null>(null);
  const [failed, setFailed] = useState(false);
  const frontEndUrl = process.env.NEXT_PUBLIC_FRONTEND_URL;

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const res = await authFetch(`${frontEndUrl}/api/messages`);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        if (cancelled) return;
        setMessages(data.messages);
        onLoaded?.(data.asOf);
      } catch (err) {
        console.error("Error loading messages:", err instanceof Error ? err.message : err);
        if (!cancelled) setFailed(true);
      }
    }
    load();
    return () => {
      cancelled = true;
    };
  }, [frontEndUrl, onLoaded]);

  if (failed) return <p className="text-ink-soft">Couldn&apos;t load your replies and tags.</p>;
  if (!messages) return <p className="text-ink-soft">Loading replies and tags...</p>;
  if (messages.length === 0) {
    return (
      <div className="rounded-xl border border-line bg-cream-light px-4 py-6 text-center">
        <p className="font-semibold">No replies or tags yet</p>
        <p className="mt-1 text-sm text-ink-soft">Replies to your comments and @tags show up here for 7 days.</p>
      </div>
    );
  }

  return (
    <ul className="grid gap-2.5">
      {messages.map((m) => {
        const colors = avatarColors(m.from.id);
        return (
          <li key={m.id}>
            <Link
              href={`/profile/notifications/${m.id}`}
              className={`flex items-start gap-3 rounded-xl border border-line px-3 py-3 shadow-[0_1px_2px_rgba(35,31,32,0.08)] transition-colors hover:bg-panel
                          focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brick
                          ${m.read ? "bg-cream-light" : "border-l-4 border-l-brick bg-white"}`}
            >
              <span
                aria-hidden="true"
                style={{ backgroundColor: colors.bg, color: colors.fg }}
                className="flex h-9 w-9 flex-none items-center justify-center rounded-full font-heading text-lg font-semibold"
              >
                {avatarLetter(m.from.username)}
              </span>
              <span className="min-w-0 flex-1">
                <span className="flex items-start justify-between gap-2">
                  <span className="min-w-0 [overflow-wrap:anywhere]">
                    <span className="font-semibold">{m.from.username}</span> {m.kind === "reply" ? "replied to you" : "tagged you"}
                  </span>
                  {!m.read && (
                    <span className="flex-none rounded-full bg-brick px-1.5 py-px text-[11px] font-semibold uppercase tracking-[0.08em] text-cream">
                      Unread
                    </span>
                  )}
                </span>
                {/* At most two lines; the whole text is one tap away. */}
                <span className={`mt-0.5 line-clamp-2 text-[15px] leading-snug [overflow-wrap:anywhere] ${m.read ? "" : "font-semibold"}`}>{m.body}</span>
                <span className="mt-1 block text-[13px] text-ink-soft">
                  {m.meal.hall} {m.meal.meal}, {formatShortDate(m.meal.date)} · {relativeTime(m.createdAt)}
                </span>
              </span>
            </Link>
          </li>
        );
      })}
    </ul>
  );
}

export default MessageList;
