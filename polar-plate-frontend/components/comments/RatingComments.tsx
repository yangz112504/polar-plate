"use client";

import Link from "next/link";
import { ChevronDown, MessageCircle } from "lucide-react";
import { useLayoutEffect, useMemo, useRef, useState } from "react";
import { CommentBox, deleteQuestion, TEXT_BUTTON } from "@/components/comments/Comments";
import CommentText from "@/components/comments/CommentText";
import Avatar from "@/components/shared/Avatar";
import ConfirmPrompt from "@/components/shared/ConfirmPrompt";
import { isTaggable } from "@/lib/mentions";
import type { HistoryEntry } from "@/lib/parseHistory";
import { relativeTime } from "@/lib/relativeTime";
import { useRatingComments, type RatingComment } from "@/lib/useRatingComments";

interface CommentRowProps {
  comment: RatingComment;
  /** User id by username, for everyone who can be tagged here; an @ with any other name is plain text. */
  taggable: ReadonlyMap<string, string>;
  /** Deletes a comment; resolves false if that failed (the thread shows why). */
  onDelete: (id: string) => Promise<boolean>;
  /** Called with the comment or reply whose Reply button was pressed. */
  onReply: (comment: RatingComment) => void;
  /** Disables Reply while a post is being saved, because it would change the draft. */
  replyLocked: boolean;
  /** Whether the replies are shown. */
  expanded?: boolean;
  /** Shows or hides the replies. */
  onToggle?: () => void;
  /** The comment to point out (it may also be one of the replies). */
  highlightId?: string;
}

/**
 * One comment: avatar, name (a link to the profile), "You" tag, time and text, with Reply, and Delete with its
 * "are you sure?" step where the server allows it. A top comment is a white card holding its replies behind
 * "View 2 replies"; a reply uses this same component, without the card look, inside that list.
 */
function CommentRow({ comment, taggable, onDelete, onReply, replyLocked, expanded = false, onToggle, highlightId }: CommentRowProps) {
  const [confirming, setConfirming] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const { author, replies } = comment;
  const highlighted = comment.id === highlightId;
  // Pointed out like in the campus comments: a tint or a brick edge; screen readers get aria-current instead.
  const look = comment.parentId
    ? `min-w-0 pt-2.5 ${highlighted ? "mt-2 rounded-lg bg-brick/10 px-2 pb-2" : ""}`
    : `min-w-0 rounded-xl border bg-white px-3 py-2.5 ${highlighted ? "border-brick" : "border-line"}`;

  /** Deletes after confirmation. On success this row is gone, so its state only matters after a failure. */
  async function confirmDelete() {
    setDeleting(true);
    if (await onDelete(comment.id)) return;
    setDeleting(false);
    setConfirming(false);
  }

  return (
    <li aria-current={highlighted || undefined} className={look}>
      <div className="flex items-start gap-2.5">
        <Avatar person={author} className="h-9 w-9 text-lg" />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-1.5">
            <Link
              href={`/people/${author.id}`}
              className="min-w-0 max-w-full truncate font-semibold text-ink underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-brick"
            >
              {author.username}
            </Link>
            {comment.isMine && (
              <span className="rounded-full bg-brick px-1.5 py-px text-[11px] font-semibold uppercase tracking-[0.08em] text-cream">
                You
              </span>
            )}
            <time dateTime={comment.createdAt} className="text-[13px] text-ink-soft">
              {relativeTime(comment.createdAt)}
            </time>
          </div>
          <CommentText body={comment.body} taggable={taggable} />
        </div>
      </div>
      <div className="-mb-1 flex flex-wrap items-center gap-1 pl-[34px]">
        <button type="button" aria-label={`Reply to ${author.username}`} disabled={replyLocked} onClick={() => onReply(comment)} className={TEXT_BUTTON}>
          Reply
        </button>
        {comment.canDelete && !confirming && (
          <button type="button" aria-label="Delete comment" onClick={() => setConfirming(true)} className={`ml-auto ${TEXT_BUTTON}`}>
            Delete
          </button>
        )}
      </div>
      {confirming && (
        <div className="mt-2">
          <ConfirmPrompt label="Confirm comment delete" busy={deleting} onConfirm={confirmDelete} onCancel={() => setConfirming(false)}>
            {deleteQuestion(replies.length)}
          </ConfirmPrompt>
        </div>
      )}
      {replies.length > 0 && (
        <>
          <button type="button" aria-expanded={expanded} onClick={onToggle} className={`ml-[34px] ${TEXT_BUTTON}`}>
            {expanded ? "Hide replies" : `View ${replies.length} ${replies.length === 1 ? "reply" : "replies"}`}
          </button>
          {expanded && (
            <ul aria-label={`Replies to ${author.username}`} className="ml-4 border-l-2 border-line pl-3">
              {replies.map((r) => (
                <CommentRow key={r.id} comment={r} taggable={taggable} onDelete={onDelete} onReply={onReply} replyLocked={replyLocked} highlightId={highlightId} />
              ))}
            </ul>
          )}
        </>
      )}
    </li>
  );
}

interface ThreadProps {
  ratingId: string;
  /** Accessible name of the thread. */
  label: string;
  /** Sentence saying who can read it. */
  audience: string;
  /** The unsent text. Owned by the parent, so it survives closing the thread. */
  draft: string;
  onDraftChange: (text: string) => void;
  /** The comment being answered. Kept next to the draft, so they can't get separated. */
  replyTo: RatingComment | null;
  onReplyToChange: (comment: RatingComment | null) => void;
  onCount: (update: (count: number) => number) => void;
  /** The comment to point out. If it is a reply, its thread starts opened. */
  highlightId?: string;
}

/**
 * The open thread: who can read it, the comments (oldest first), and the box. The box only appears once the
 * comments have loaded, so a new comment can't be overwritten by an answer that is still on its way. That one
 * box also writes replies: pressing Reply points it at a comment.
 */
function Thread({ ratingId, label, audience, draft, onDraftChange, replyTo, onReplyToChange, onCount, highlightId }: ThreadProps) {
  const { comments, people, status, error, retry, post, remove } = useRatingComments(ratingId, onCount);
  const [posting, setPosting] = useState(false);
  // Ids of the top comments whose replies are shown.
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const taggable = useMemo(() => new Map(people.map((p) => [p.username, p.id])), [people]);
  // Nobody needs to tag themselves, and some older names can't be tagged.
  const suggestions = useMemo(() => people.filter((p) => !p.isMe && isTaggable(p.username)), [people]);
  // Only a comment still on screen can be answered; it may have been deleted meanwhile.
  const target = replyTo && comments.some((c) => c.id === replyTo.id || c.replies.some((r) => r.id === replyTo.id)) ? replyTo : null;

  // Opens the pointed-out reply's thread once the comments are there. Only once, so the user can close it again.
  // A layout effect runs before the browser paints, so the thread never shows closed for a moment first.
  const highlightShown = useRef(false);
  useLayoutEffect(() => {
    if (highlightShown.current) return;
    const parent = comments.find((c) => c.replies.some((r) => r.id === highlightId));
    if (!parent) return;
    highlightShown.current = true;
    setExpanded((ids) => new Set(ids).add(parent.id));
  }, [comments, highlightId]);

  /** The "@name " a reply starts with. Only when answering someone else's reply, and only if they can be tagged here. */
  const prefixFor = (c: RatingComment | null) => (c?.parentId && suggestions.some((p) => p.id === c.author.id) ? `@${c.author.username} ` : "");

  /** Points the box at `next` (null = normal comment), swapping the old "@name " for the new one and keeping the draft. */
  function changeTarget(next: RatingComment | null) {
    const oldPrefix = prefixFor(replyTo);
    onDraftChange(prefixFor(next) + (draft.startsWith(oldPrefix) ? draft.slice(oldPrefix.length) : draft));
    onReplyToChange(next);
    inputRef.current?.focus();
  }

  /** Shows or hides one top comment's replies. */
  function toggleReplies(id: string) {
    setExpanded((ids) => {
      const next = new Set(ids);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  }

  /** Posts the text as a comment or a reply. Only once saved, the box is cleared and a reply's thread opens. */
  async function submit(body: string) {
    setPosting(true);
    const saved = await post(body, target?.id);
    setPosting(false);
    if (!saved) return;
    onDraftChange("");
    if (target) setExpanded((ids) => new Set(ids).add(target.parentId ?? target.id));
    onReplyToChange(null);
  }

  return (
    <section aria-label={label} className="mt-1 space-y-3">
      <p className="text-xs text-ink-soft [overflow-wrap:anywhere]">{audience}</p>
      {status === "loading" && <p role="status" className="text-sm text-ink-soft">Loading comments…</p>}
      {status === "ready" && comments.length === 0 && <p className="text-sm text-ink-soft">No comments yet.</p>}
      {comments.length > 0 && (
        <ul className="space-y-2">
          {comments.map((c) => (
            <CommentRow
              key={c.id}
              comment={c}
              taggable={taggable}
              onDelete={remove}
              onReply={changeTarget}
              replyLocked={posting}
              expanded={expanded.has(c.id)}
              onToggle={() => toggleReplies(c.id)}
              highlightId={highlightId}
            />
          ))}
        </ul>
      )}
      {error && (
        <p role="alert" className="rounded-md bg-brick/10 px-3 py-2 text-sm font-medium text-brick">
          {error}
        </p>
      )}
      {status === "failed" && (
        <button
          type="button"
          onClick={retry}
          className="min-h-11 cursor-pointer rounded-md border border-brick px-5 font-medium text-brick transition-colors hover:bg-brick/10
                     focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brick"
        >
          Try again
        </button>
      )}
      {status === "ready" && (
        <CommentBox
          text={draft}
          onTextChange={onDraftChange}
          replyingTo={target?.author.username ?? null}
          onCancelReply={() => changeTarget(null)}
          onPost={submit}
          posting={posting}
          inputRef={inputRef}
          people={suggestions}
        />
      )}
    </section>
  );
}

interface RatingCommentsProps {
  entry: HistoryEntry;
  /** The number on the button. Owned by the parent, which may need it elsewhere. */
  count: number;
  /** Called with an update function when a comment was added or deleted, or loading showed another number. */
  onCount: (update: (count: number) => number) => void;
  /** Whose rating it is, on someone else's profile. Leave it out for your own ratings. */
  ownerName?: string;
  /** The comment a notification is about: the thread starts open, with this comment pointed out. */
  highlightId?: string;
}

/**
 * The comments under one rating: a "Comments (2)" button that opens the thread in place. Only the rating's
 * owner and that person's friends can read them (SystemDesign.md #46); the server enforces that, this only
 * says it. The thread loads each time it is opened.
 */
function RatingComments({ entry, count, onCount, ownerName, highlightId }: RatingCommentsProps) {
  const [open, setOpen] = useState(highlightId !== undefined);
  const [draft, setDraft] = useState("");
  const [replyTo, setReplyTo] = useState<RatingComment | null>(null);
  const audience = ownerName
    ? `Only ${ownerName} and ${ownerName}'s friends can see these comments`
    : "Only you and your friends can see these comments";

  return (
    <div className="mt-3 border-t border-line pt-1">
      <button type="button" aria-expanded={open} onClick={() => setOpen((o) => !o)} className={`-ml-3 flex items-center gap-1.5 ${TEXT_BUTTON}`}>
        <MessageCircle aria-hidden="true" className="h-4 w-4" />
        {`Comments (${count})`}
        <ChevronDown aria-hidden="true" className={`h-4 w-4 transition-transform motion-reduce:transition-none ${open ? "rotate-180" : ""}`} />
      </button>
      {open && (
        <Thread
          ratingId={entry.ratingId}
          label={`Comments on ${entry.hall} ${entry.mealType}`}
          audience={audience}
          draft={draft}
          onDraftChange={setDraft}
          replyTo={replyTo}
          onReplyToChange={setReplyTo}
          onCount={onCount}
          highlightId={highlightId}
        />
      )}
    </div>
  );
}

export default RatingComments;
