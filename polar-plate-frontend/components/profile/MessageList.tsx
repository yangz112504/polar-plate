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
  /** "comment" = someone commented on your rating. */
  kind: "reply" | "mention" | "comment";
  createdAt: string;
  read: boolean;
  body: string;
  from: { id: string; username: string };
  meal: { date: string; hall: string; meal: string };
  /** For a comment on a rating: whose rating it is. Null for a campus comment. */
  ratingOwner: { id: string; username: string; isMe: boolean } | null;
};

/**
 * Says what happened, to follow the sender's name.
 * @param m The message.
 * @returns e.g. "replied to you", or for a comment on a rating "tagged you on ann's rating".
 */
function whatHappened({ kind, ratingOwner }: Message): string {
  if (kind === "comment") return "commented on your rating";
  const action = kind === "reply" ? "replied to you" : "tagged you";
  if (!ratingOwner) return action;
  return `${action} on ${ratingOwner.isMe ? "your" : `${ratingOwner.username}'s`} rating`;
}

/**
 * The lower part of the Notifications page: replies to you, tags of you and comments on your ratings, newest first.
 * The server sends one page at a time; "Show older" adds the next one below. Each row links to its
 * conversation. Every row is a solid card; unread ones are white with a brick edge, bold text and an "Unread" label.
 * Side effects: GET /api/messages when it appears, and for each older page. The rows keep their look while the page is open, even after
 * the page has reported them as seen.
 * @param onLoaded Called once the first page is on screen, with the server's time when it read it. Not for older
 *        pages: their later time would also cover messages that arrived meanwhile and aren't shown. Must be stable
 *        (e.g. a state setter): a new function would load the list again.
 */
function MessageList({ onLoaded }: { onLoaded?: (asOf: string) => void }) {
  // null until loaded.
  const [messages, setMessages] = useState<Message[] | null>(null);
  const [failed, setFailed] = useState(false);
  // Where the next older page starts, as the server gave it; null when there are no more.
  const [nextCursor, setNextCursor] = useState<string | null>(null);
  const [older, setOlder] = useState<"idle" | "loading" | "failed">("idle");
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
        setNextCursor(data.nextCursor ?? null);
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

  /** Loads the next older page and adds it below. The button is disabled meanwhile, so a page can't load twice. */
  async function showOlder(before: string) {
    setOlder("loading");
    try {
      const res = await authFetch(`${frontEndUrl}/api/messages?before=${encodeURIComponent(before)}`);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const data = await res.json();
      setMessages((shown) => [...(shown ?? []), ...data.messages]);
      setNextCursor(data.nextCursor ?? null);
      setOlder("idle");
    } catch (err) {
      console.error("Error loading older messages:", err instanceof Error ? err.message : err);
      setOlder("failed");
    }
  }

  if (failed) return <p className="text-ink-soft">Couldn&apos;t load your replies and tags.</p>;
  if (!messages) return <p className="text-ink-soft">Loading replies and tags...</p>;
  if (messages.length === 0) {
    return (
      <div className="rounded-xl border border-line bg-cream-light px-4 py-6 text-center">
        <p className="font-semibold">No replies or tags yet</p>
        <p className="mt-1 text-sm text-ink-soft">Replies to your comments and @tags show up here, and so do comments on your ratings.</p>
      </div>
    );
  }

  return (
    <>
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
                      <span className="font-semibold">{m.from.username}</span> {whatHappened(m)}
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
      {nextCursor && (
        <div className="mt-4 text-center">
          {older === "failed" && (
            <p role="alert" className="mb-2 text-ink-soft">
              Couldn&apos;t load older notifications.
            </p>
          )}
          <button
            type="button"
            disabled={older === "loading"}
            onClick={() => showOlder(nextCursor)}
            className="min-h-11 cursor-pointer rounded-md border border-brick px-5 font-medium text-brick transition-colors hover:bg-brick/10
                       focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brick
                       disabled:cursor-not-allowed disabled:opacity-50"
          >
            {older === "failed" ? "Try again" : "Show older"}
          </button>
        </div>
      )}
    </>
  );
}

export default MessageList;
