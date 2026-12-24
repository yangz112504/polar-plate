"use client";

import Link from "next/link";
import { ThumbsDown, ThumbsUp, X } from "lucide-react";
import { useId, useRef, useState, type FormEvent, type RefObject } from "react";
import MentionTextarea from "@/components/MentionTextarea";
import ConfirmPrompt from "@/components/profile/ConfirmPrompt";
import { avatarColors, avatarLetter } from "@/lib/avatar";
import { isTaggable, splitMentions } from "@/lib/mentions";
import { relativeTime } from "@/lib/relativeTime";
import { findComment, type CommentItem, type CommentThread } from "@/lib/useComments";

/** Longest comment allowed; the server enforces the same limit (backend `MAX_COMMENT_LENGTH`). */
export const MAX_COMMENT_LENGTH = 500;

interface CommentsProps {
  /** The shared comment state and actions from `useComments`. */
  thread: CommentThread;
  /**
   * Set when showing a single conversation (the conversation page): the id of its top comment. Its replies are
   * then always open, and the box answers it without pressing Reply first.
   */
  threadId?: string;
  /** Id of a comment to point out. */
  highlightId?: string;
  /** Hides the box and every button, for a meal that is over. */
  readOnly?: boolean;
}

interface CommentBoxProps {
  /** The draft. Owned by the parent, because pressing Reply on a card changes it too. */
  text: string;
  onTextChange: (text: string) => void;
  /** Username being replied to; null when writing a normal comment. */
  replyingTo: string | null;
  onCancelReply: () => void;
  /** Sends the trimmed text. */
  onPost: (body: string) => void;
  /** True while a post is being saved; the box is locked so nothing typed meanwhile gets lost. */
  posting: boolean;
  /** Lets the parent focus the box. */
  inputRef: RefObject<HTMLTextAreaElement | null>;
}

/**
 * The white comment box: a textarea (with @username suggestions) with a live `n/500` counter and a Post button. Post is disabled
 * while the text is empty (spaces don't count) or too long, and while a post is in flight. The text is
 * cleared only after the server saved it, so nothing is lost when posting fails. While replying, a line
 * above the text names the person and has an ✕ to go back to a normal comment.
 */
function CommentBox({ text, onTextChange, replyingTo, onCancelReply, onPost, posting, inputRef }: CommentBoxProps) {
  const counterId = useId();
  const tooLong = text.length > MAX_COMMENT_LENGTH;
  const canPost = text.trim().length > 0 && !tooLong && !posting;

  /** Submits the form, unless the draft can't be posted. */
  function submit(e: FormEvent) {
    e.preventDefault();
    if (canPost) onPost(text.trim());
  }

  return (
    // White card with a stronger shadow than the comment cards, so the box is the thing that stands out.
    <form
      onSubmit={submit}
      className="flex-none rounded-2xl border-2 border-line bg-white p-3 shadow-[0_4px_14px_rgba(35,31,32,0.12)]
                 transition-colors focus-within:border-brick"
    >
      {replyingTo !== null && (
        <div className="-mt-2 mb-1 flex items-center justify-between gap-2 text-[13px] font-medium text-ink-soft">
          <span className="min-w-0 truncate">{`Replying to ${replyingTo}`}</span>
          <button
            type="button"
            aria-label="Cancel reply"
            disabled={posting}
            onClick={onCancelReply}
            className="-mr-2 flex h-11 w-11 flex-none cursor-pointer items-center justify-center rounded-full transition-colors
                       hover:bg-panel focus-visible:outline-2 focus-visible:outline-brick"
          >
            <X aria-hidden="true" className="h-4 w-4" />
          </button>
        </div>
      )}
      <MentionTextarea
        value={text}
        onChange={onTextChange}
        inputRef={inputRef}
        label="Write a comment"
        placeholder="Share your thoughts here…"
        readOnly={posting}
        describedBy={counterId}
      />
      <div className="mt-2 flex items-center justify-between gap-3">
        <span id={counterId} className={`text-[13px] tabular-nums ${tooLong ? "font-semibold text-brick" : "text-ink-soft"}`}>
          {text.length}/{MAX_COMMENT_LENGTH}
        </span>
        <button
          type="submit"
          disabled={!canPost}
          className="min-h-11 cursor-pointer rounded-full bg-brick px-5 font-medium text-cream transition-colors
                     hover:bg-brick-dark disabled:cursor-not-allowed disabled:opacity-50
                     focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brick"
        >
          Post
        </button>
      </div>
    </form>
  );
}

/** Color of a picked vote: green for 👍, the theme's brick red for 👎. Unpicked buttons stay grey. */
const ACTIVE_COLOR = { up: "text-green-700", down: "text-brick" } as const;

/**
 * One 👍 or 👎 button with its own count. `aria-pressed` tells screen readers whether it is your vote;
 * the icon is filled when it is.
 */
function VoteButton({ kind, count, active, locked, onPress }: { kind: "up" | "down"; count: number; active: boolean; locked: boolean; onPress: () => void }) {
  const Icon = kind === "up" ? ThumbsUp : ThumbsDown;
  return (
    <button
      type="button"
      aria-label={kind === "up" ? "Upvote" : "Downvote"}
      aria-pressed={active}
      disabled={locked}
      onClick={onPress}
      className={`flex min-h-11 min-w-11 cursor-pointer items-center justify-center gap-1.5 rounded-full px-2.5 text-sm font-semibold
                  transition-colors hover:bg-panel focus-visible:outline-2 focus-visible:outline-brick
                  ${active ? ACTIVE_COLOR[kind] : "text-ink-soft"}`}
    >
      <Icon aria-hidden="true" className="h-[18px] w-[18px]" fill={active ? "currentColor" : "none"} />
      <span className="tabular-nums">{count}</span>
    </button>
  );
}

/**
 * The delete question, warning about replies that go with the comment.
 * @param replies How many replies the comment has.
 */
function deleteQuestion(replies: number): string {
  if (replies === 0) return "Delete this comment?";
  return `Delete this comment and its ${replies} ${replies === 1 ? "reply" : "replies"}?`;
}

/** Quiet text buttons on a card (Reply, Delete, View replies). */
const TEXT_BUTTON =
  "min-h-11 cursor-pointer rounded-full px-3 text-sm font-medium text-ink-soft transition-colors " +
  "hover:bg-panel hover:text-brick focus-visible:outline-2 focus-visible:outline-brick";

interface CommentCardProps {
  comment: CommentItem;
  thread: CommentThread;
  /** Called with the comment or reply whose Reply button was pressed. */
  onReply: (comment: CommentItem) => void;
  /** Disables Reply while a post is being saved, because it would change the draft. */
  replyLocked: boolean;
  /** Whether the replies are shown. */
  expanded?: boolean;
  /** Shows or hides the replies. Without it there is no toggle button. */
  onToggle?: () => void;
  highlightId?: string;
  readOnly?: boolean;
}

/**
 * One comment: letter avatar (colored by the author's id), name, "You" tag, relative time, the text,
 * vote buttons, Reply, and, on your own comments, Delete with an "are you sure?" step. A top comment is a
 * white card holding its replies behind "View 2 replies"; a reply uses this same component, without the
 * card look, inside that list.
 */
function CommentCard({ comment, thread, onReply, replyLocked, expanded = false, onToggle, highlightId, readOnly = false }: CommentCardProps) {
  const [confirming, setConfirming] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const colors = avatarColors(comment.author.id);
  const locked = thread.votePending.has(comment.id);
  const highlighted = comment.id === highlightId;
  // A tint and a brick edge; screen readers get aria-current instead.
  const look = comment.parentId
    ? `min-w-0 pt-2.5 ${highlighted ? "mt-2 rounded-lg bg-brick/10 px-2 pb-2" : ""}`
    : `min-w-0 rounded-xl border bg-white px-3 py-2.5 shadow-[0_1px_2px_rgba(35,31,32,0.08)] ${highlighted ? "border-brick" : "border-line"}`;

  /** Deletes after confirmation; on failure the prompt closes and the hook shows the error. */
  async function confirmDelete() {
    setDeleting(true);
    const deleted = await thread.remove(comment.id);
    // On success this card unmounts, so only reset state when it is still here.
    if (!deleted) {
      setDeleting(false);
      setConfirming(false);
    }
  }

  return (
    <li aria-current={highlighted || undefined} className={look}>
      <div className="flex items-start gap-2.5">
        <span
          data-testid="avatar"
          aria-hidden="true"
          style={{ backgroundColor: colors.bg, color: colors.fg }}
          className="flex h-9 w-9 flex-none items-center justify-center rounded-full font-heading text-lg font-semibold"
        >
          {avatarLetter(comment.author.username) || "?"}
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-x-1.5">
            <Link
              href={`/people/${comment.author.id}`}
              className="min-w-0 max-w-full truncate font-semibold text-ink underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-brick"
            >
              {comment.author.username}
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
          {/* Plain text only (React escapes it), never HTML. pre-wrap keeps line breaks. overflow-wrap:anywhere
              (not Tailwind's break-words) also shrinks the card's minimum width, so one long word can't stretch it. */}
          <p className="mt-0.5 whitespace-pre-wrap text-[15px] leading-snug text-ink [overflow-wrap:anywhere]">
            {splitMentions(comment.body).map((part, i) =>
              part.isMention ? (
                <span key={i} className="font-semibold">
                  {part.text}
                </span>
              ) : (
                part.text
              ),
            )}
          </p>
        </div>
      </div>
      {!readOnly && (
        <div className="-mb-1 mt-1 flex flex-wrap items-center gap-1 pl-[46px]">
          {/* Locked while this comment's vote is being saved (aria-busy tells screen readers why they're disabled). */}
          <div role="group" aria-label="Votes" aria-busy={locked} className="flex items-center gap-1">
            <VoteButton kind="up" count={comment.upvotes} active={comment.myVote === 1} locked={locked} onPress={() => thread.vote(comment.id, 1)} />
            <VoteButton kind="down" count={comment.downvotes} active={comment.myVote === -1} locked={locked} onPress={() => thread.vote(comment.id, -1)} />
          </div>
          <button
            type="button"
            aria-label={`Reply to ${comment.author.username}`}
            disabled={replyLocked}
            onClick={() => onReply(comment)}
            className={TEXT_BUTTON}
          >
            Reply
          </button>
          {comment.isMine && !confirming && (
            <button type="button" aria-label="Delete comment" onClick={() => setConfirming(true)} className={`ml-auto ${TEXT_BUTTON}`}>
              Delete
            </button>
          )}
        </div>
      )}
      {confirming && (
        <div className="mt-2">
          <ConfirmPrompt label="Confirm comment delete" busy={deleting} onConfirm={confirmDelete} onCancel={() => setConfirming(false)}>
            {deleteQuestion(comment.replies.length)}
          </ConfirmPrompt>
        </div>
      )}
      {comment.replies.length > 0 && (
        <>
          {onToggle && (
            <button type="button" aria-expanded={expanded} onClick={onToggle} className={`ml-[34px] ${TEXT_BUTTON}`}>
              {expanded ? "Hide replies" : `View ${comment.replies.length} ${comment.replies.length === 1 ? "reply" : "replies"}`}
            </button>
          )}
          {expanded && (
            <ul aria-label={`Replies to ${comment.author.username}`} className="ml-4 border-l-2 border-line pl-3">
              {comment.replies.map((r) => (
                <CommentCard key={r.id} comment={r} thread={thread} onReply={onReply} replyLocked={replyLocked} highlightId={highlightId} readOnly={readOnly} />
              ))}
            </ul>
          )}
        </>
      )}
    </li>
  );
}

/**
 * Comments, newest first, one per row (SystemDesign.md #39): a meal's whole list, or a single conversation
 * on the conversation page (`threadId`). The meal's list is shown inside `CommentsSheet` on every screen size: the list scrolls and the box (with the alert for the
 * last failed post, vote or delete) is pinned at the bottom, like Instagram. The sheet supplies the heading.
 * That one box also writes replies: pressing Reply on a card points it at that comment.
 */
function Comments({ thread, threadId, highlightId, readOnly = false }: CommentsProps) {
  const [text, setText] = useState("");
  const [posting, setPosting] = useState(false);
  const [replyTo, setReplyTo] = useState<CommentItem | null>(null);
  // Ids of the top comments whose replies are shown.
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  const inputRef = useRef<HTMLTextAreaElement>(null);
  // Only a comment still on screen can be replied to: it may have been deleted, or belong to the hall or
  // meal the user just left. Derived on each render, so there is no second state to keep in sync.
  const target = replyTo && findComment(thread.comments, replyTo.id) ? replyTo : null;

  /**
   * The "@name " a reply starts with. Only when answering someone's reply: a top comment's author is
   * already clear from the thread, nobody needs to tag themselves, and some older names can't be tagged.
   */
  const prefixFor = (c: CommentItem | null) => (c?.parentId && !c.isMine && isTaggable(c.author.username) ? `@${c.author.username} ` : "");

  /** Points the box at `next` (null = normal comment), swapping the old "@name " for the new one and keeping the draft. */
  function changeTarget(next: CommentItem | null) {
    const oldPrefix = prefixFor(replyTo);
    setText((t) => prefixFor(next) + (t.startsWith(oldPrefix) ? t.slice(oldPrefix.length) : t));
    setReplyTo(next);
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

  /**
   * Posts the draft as a comment or a reply. Once saved, the box is cleared, and after a reply its thread
   * opens so the user sees it. If it fails, the draft and the reply target stay.
   */
  async function submitDraft(body: string) {
    setPosting(true);
    const saved = await thread.post(body, target?.id ?? threadId);
    setPosting(false);
    if (!saved) return;
    setText("");
    if (target) {
      setExpanded((ids) => new Set(ids).add(target.parentId ?? target.id));
      setReplyTo(null);
    }
  }

  const list = thread.loading ? (
    <p className="py-3 text-center text-ink-soft">Loading comments...</p>
  ) : thread.loadFailed ? (
    <p className="py-3 text-center text-ink-soft">Couldn&apos;t load comments.</p>
  ) : thread.comments.length === 0 ? (
    <p className="py-3 text-center text-ink-soft">No comments yet. Be the first!</p>
  ) : (
    <ul className="grid gap-2.5">
      {thread.comments.map((c) => (
        <CommentCard
          key={c.id}
          comment={c}
          thread={thread}
          onReply={changeTarget}
          replyLocked={posting}
          expanded={threadId !== undefined || expanded.has(c.id)}
          onToggle={threadId === undefined ? () => toggleReplies(c.id) : undefined}
          highlightId={highlightId}
          readOnly={readOnly}
        />
      ))}
    </ul>
  );

  // The sheet needs side padding; the conversation page already has its own, and phones have no width to spare.
  const sideSpace = threadId === undefined ? "px-4" : "";

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className={`min-h-0 flex-1 overflow-y-auto py-3 ${sideSpace}`}>{list}</div>
      {!readOnly && (
        <div className={`flex-none space-y-2 border-t border-line pb-[max(12px,env(safe-area-inset-bottom))] pt-3 ${sideSpace}`}>
          {thread.error && (
            <p role="alert" className="rounded-md bg-brick/10 px-3 py-2 text-sm font-medium text-brick">
              {thread.error}
            </p>
          )}
          <CommentBox
            text={text}
            onTextChange={setText}
            replyingTo={target?.author.username ?? null}
            onCancelReply={() => changeTarget(null)}
            onPost={submitDraft}
          posting={posting}
            inputRef={inputRef}
          />
        </div>
      )}
    </div>
  );
}

export default Comments;
