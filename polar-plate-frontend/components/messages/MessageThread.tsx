"use client";

import Link from "next/link";
import { useState } from "react";
import Comments from "@/components/comments/Comments";
import MealMenu from "@/components/menu/MealMenu";
import RatedMeal from "@/components/ratings/RatedMeal";
import RatingActions from "@/components/ratings/RatingActions";
import RatingComments from "@/components/comments/RatingComments";
import { formatShortDate } from "@/components/stats/format";
import { useMessageThread, type RatedInfo } from "@/lib/useMessageThread";

interface MessageThreadProps {
  messageId: string;
  /** Called once the message was saved as read, so the page can refresh the unread badge. */
  onRead: () => void;
}

/**
 * What a message about a comment on a rating opens: only that rating, as on its owner's profile, with its comments
 * already open and the one the message is about pointed out. You can answer whatever day the meal was.
 */
function RatingConversation({ owner, entry, highlightId }: RatedInfo) {
  const [expanded, setExpanded] = useState(false);
  const [commentCount, setCommentCount] = useState(entry.commentCount);
  return (
    <section>
      <h2 className="mb-3 text-xl font-semibold [overflow-wrap:anywhere]">
        {owner.isMe ? (
          "Your rating"
        ) : (
          <Link
            href={`/people/${owner.id}`}
            className="underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-brick"
          >
            {`${owner.username}'s rating`}
          </Link>
        )}
      </h2>
      <ul>
        <RatedMeal
          entry={entry}
          expanded={expanded}
          actions={<RatingActions entry={entry} expanded={expanded} onToggleExpanded={() => setExpanded((e) => !e)} />}
        >
          <RatingComments
            entry={entry}
            count={commentCount}
            onCount={setCommentCount}
            ownerName={owner.isMe ? undefined : owner.username}
            highlightId={highlightId}
          />
        </RatedMeal>
      </ul>
    </section>
  );
}

/**
 * The conversation behind one message. For a comment on a rating see `RatingConversation`. For a campus comment:
 * the meal and what it served, then the comments, with the one the message is about pointed out. Today's
 * conversations work like the comments sheet (reply, vote, delete your own); older ones are read-only,
 * because only today's meals take comments.
 */
function MessageThread({ messageId, onRead }: MessageThreadProps) {
  const [fullMenu, setFullMenu] = useState(false);
  const { status, info, rated, thread } = useMessageThread(messageId, onRead);

  if (status === "loading") return <p className="text-ink-soft">Loading conversation...</p>;
  if (status === "failed") return <p className="text-ink-soft">Couldn&apos;t load this conversation.</p>;
  // The key gives another message a fresh start, instead of the previous one's open menu, draft and comments.
  if (status === "ready" && rated) return <RatingConversation key={messageId} {...rated} />;
  // An empty list means the user just deleted the top comment, which ends the conversation.
  const top = thread.comments[0];
  if (status === "missing" || !info || !top) {
    return <p className="text-ink-soft">This conversation is no longer available. It may have been deleted.</p>;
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
