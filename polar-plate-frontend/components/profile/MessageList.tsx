"use client";

import { X } from "lucide-react";
import Link from "next/link";
import { useEffect, useState } from "react";
import { toast } from "react-toastify";
import ConfirmPrompt from "@/components/profile/ConfirmPrompt";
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
 * The X on a row deletes that notification at once; "Clear all" asks first (SystemDesign.md #53).
 * Side effects: GET /api/messages when it appears, and for each older page; DELETE when deleting. The rows keep their look while the page is open, even after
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
  // The server's time when it read the first page. "Clear all" sends it, so what arrived since then is kept.
  const [asOf, setAsOf] = useState("");
  const [clearAll, setClearAll] = useState<"idle" | "asking" | "sending">("idle");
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
        setAsOf(data.asOf);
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

  /** Deletes one notification. A 404 means it was already gone (e.g. deleted in another tab), so the row goes too. */
  async function deleteOne(id: string) {
    try {
      const res = await authFetch(`${frontEndUrl}/api/messages/${id}`, { method: "DELETE" });
      if (!res.ok && res.status !== 404) throw new Error(`HTTP ${res.status}`);
      // From the latest list, because two can be deleted at once.
      setMessages((shown) => shown && shown.filter((m) => m.id !== id));
    } catch (err) {
      console.error("Error deleting a notification:", err instanceof Error ? err.message : err);
      toast.error("Couldn't delete the notification. Please try again.");
    }
  }

  /** Deletes every notification up to `asOf`, also the older pages that were not loaded. */
  async function deleteAll() {
    setClearAll("sending");
    try {
      const res = await authFetch(`${frontEndUrl}/api/messages?upTo=${encodeURIComponent(asOf)}`, { method: "DELETE" });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      setMessages([]);
      setNextCursor(null);
    } catch (err) {
      console.error("Error clearing notifications:", err instanceof Error ? err.message : err);
      toast.error("Couldn't clear your notifications. Please try again.");
    }
    setClearAll("idle");
  }

  if (failed) return <p className="text-ink-soft">Couldn&apos;t load your replies and tags.</p>;
  if (!messages) return <p className="text-ink-soft">Loading replies and tags...</p>;
  // With older ones left to load, the list is not empty yet.
  if (messages.length === 0 && !nextCursor) {
    return (
      <div className="rounded-xl border border-line bg-cream-light px-4 py-6 text-center">
        <p className="font-semibold">No replies or tags yet</p>
        <p className="mt-1 text-sm text-ink-soft">Replies to your comments and @tags show up here, and so do comments on your ratings.</p>
      </div>
    );
  }

  return (
    <>
      {/* Not while an older page is on its way: it could arrive after the clear and show rows that no longer exist. */}
      {clearAll === "idle" ? (
        <div className="-mb-2 flex justify-end">
          <button
            type="button"
            disabled={older === "loading"}
            onClick={() => setClearAll("asking")}
            className="min-h-11 cursor-pointer rounded-md px-3 font-medium text-brick transition-colors hover:bg-brick/10
                       focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-brick
                       disabled:cursor-not-allowed disabled:opacity-50"
          >
            Clear all
          </button>
        </div>
      ) : (
        <ConfirmPrompt
          label="Confirm clear all"
          busy={clearAll === "sending" || older === "loading"}
          onConfirm={deleteAll}
          onCancel={() => setClearAll("idle")}
        >
          Delete all your notifications, including older ones not shown here? Friend requests and the comments themselves stay.
        </ConfirmPrompt>
      )}
      <ul className="grid gap-2.5">
        {messages.map((m) => {
          const colors = avatarColors(m.from.id);
          return (
            <li key={m.id} className="relative">
              <Link
                href={`/profile/notifications/${m.id}`}
                className={`flex items-start gap-3 rounded-xl border border-line py-3 pl-3 pr-12 shadow-[0_1px_2px_rgba(35,31,32,0.08)] transition-colors hover:bg-panel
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
              {/* Beside the link, not in it: a tap here must not open the conversation. The link's right padding keeps room for it. */}
              <button
                type="button"
                aria-label={`Delete notification: ${m.from.username} ${whatHappened(m)}`}
                onClick={() => deleteOne(m.id)}
                className="absolute right-0.5 top-0.5 flex h-11 w-11 cursor-pointer items-center justify-center rounded-full text-ink-soft
                           transition-colors hover:bg-brick/10 hover:text-brick focus-visible:outline-2 focus-visible:outline-offset-[-2px]
                           focus-visible:outline-brick"
              >
                <X aria-hidden="true" className="h-[18px] w-[18px]" />
              </button>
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
            disabled={older === "loading" || clearAll === "sending"}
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
