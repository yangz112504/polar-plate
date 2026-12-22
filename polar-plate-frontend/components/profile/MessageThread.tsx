"use client";

import { useState } from "react";
import Comments from "@/components/Comments";
import MealMenu from "@/components/profile/MealMenu";
import { formatShortDate } from "@/components/stats/format";
import { useMessageThread } from "@/lib/useMessageThread";

interface MessageThreadProps {
  messageId: string;
  /** Called once the message was saved as read, so the page can refresh the unread badge. */
  onRead: () => void;
}

/**
 * The conversation behind one message: the meal and what it served, then the comments, with the one the
 * message is about pointed out. Today's
 * conversations work like the comments sheet (reply, vote, delete your own); older ones are read-only,
 * because only today's meals take comments.
 */
function MessageThread({ messageId, onRead }: MessageThreadProps) {
  const [fullMenu, setFullMenu] = useState(false);
  const { status, info, thread } = useMessageThread(messageId, onRead);

  if (status === "loading") return <p className="text-ink-soft">Loading conversation...</p>;
  if (status === "failed") return <p className="text-ink-soft">Couldn&apos;t load this conversation.</p>;
  // An empty list means the user just deleted the top comment, which ends the conversation.
  const top = thread.comments[0];
  if (status === "missing" || !info || !top) {
    return <p className="text-ink-soft">This conversation is no longer available. It may have expired or been deleted.</p>;
  }

  const { hall, meal, date, items } = info.meal;
  return (
    <section>
      <h2 className="text-xl font-semibold">
        {hall} {meal}, {formatShortDate(date)}
      </h2>
      {!info.canReply && (
        <p className="mt-1 text-sm text-ink-soft">You can only reply to today&apos;s meals, so this conversation is read-only.</p>
      )}
      <div className="mt-3 rounded-lg border border-line bg-cream-light p-4">
        <MealMenu items={items} expanded={fullMenu} />
        {items !== null && (
          <button
            type="button"
            aria-expanded={fullMenu}
            onClick={() => setFullMenu((open) => !open)}
            className="-mb-2 mt-1 min-h-11 cursor-pointer rounded-md text-sm font-medium text-brick underline-offset-2 hover:underline
                       focus-visible:outline-2 focus-visible:outline-brick"
          >
            {fullMenu ? "Show main dishes only" : "View full menu"}
          </button>
        )}
      </div>
      <Comments thread={thread} threadId={top.id} highlightId={info.highlightId} readOnly={!info.canReply} />
    </section>
  );
}

export default MessageThread;
