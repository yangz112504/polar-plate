"use client";

import { ThumbsDown, ThumbsUp } from "lucide-react";
import { useId, useState, type FormEvent } from "react";
import ConfirmPrompt from "@/components/profile/ConfirmPrompt";
import { avatarColors, avatarLetter } from "@/lib/avatar";
import { relativeTime } from "@/lib/relativeTime";
import type { CommentItem, CommentThread } from "@/lib/useComments";

/** Longest comment allowed; the server enforces the same limit (backend `MAX_COMMENT_LENGTH`). */
export const MAX_COMMENT_LENGTH = 500;

interface CommentsProps {
  /** The shared comment state and actions from `useComments`. */
  thread: CommentThread;
}

/**
 * The white comment box: a textarea with a live `n/500` counter and a Post button. Post is disabled
 * while the text is empty (spaces don't count) or too long, and while a post is in flight. The text is
 * cleared only after the server saved it, so nothing is lost when posting fails.
 * @param props.onPost Sends the text; resolves true when it was saved.
 */
function CommentBox({ onPost }: { onPost: (body: string) => Promise<boolean> }) {
  const [text, setText] = useState("");
  const [posting, setPosting] = useState(false);
  const counterId = useId();
  const tooLong = text.length > MAX_COMMENT_LENGTH;
  const canPost = text.trim().length > 0 && !tooLong && !posting;

  /** Submits the form (button or Enter in a form) and clears the box on success. */
  async function submit(e: FormEvent) {
    e.preventDefault();
    if (!canPost) return;
    setPosting(true);
    const saved = await onPost(text.trim());
    setPosting(false);
    if (saved) setText("");
  }

  return (
    // White card with a stronger shadow than the comment cards, so the box is the thing that stands out.
    <form
      onSubmit={submit}
      className="flex-none rounded-2xl border-2 border-line bg-white p-3 shadow-[0_4px_14px_rgba(35,31,32,0.12)]
                 transition-colors focus-within:border-brick"
    >
      <textarea
        aria-label="Write a comment"
        aria-describedby={counterId}
        placeholder="Share your thoughts here…"
        value={text}
        onChange={(e) => setText(e.target.value)}
        rows={2}
        className="block w-full resize-none bg-transparent text-base leading-snug text-ink placeholder:text-ink-soft focus:outline-none"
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
 * One comment card: letter avatar (colored by the author's id), name, "You" tag, relative time, the
 * text, vote buttons, and, on your own comments, Delete with an "are you sure?" step.
 */
function CommentCard({ comment, thread }: { comment: CommentItem; thread: CommentThread }) {
  const [confirming, setConfirming] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const colors = avatarColors(comment.author.id);
  const locked = thread.votePending.has(comment.id);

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
    <li className="min-w-0 rounded-xl border border-line bg-white px-3 py-2.5 shadow-[0_1px_2px_rgba(35,31,32,0.08)]">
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
            <span className="min-w-0 max-w-full truncate font-semibold text-ink">{comment.author.username}</span>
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
            {comment.body}
          </p>
        </div>
      </div>
      <div className="-mb-1 mt-1 flex items-center gap-1 pl-[46px]">
        {/* Locked while this comment's vote is being saved (aria-busy tells screen readers why they're disabled). */}
        <div role="group" aria-label="Votes" aria-busy={locked} className="flex items-center gap-1">
          <VoteButton kind="up" count={comment.upvotes} active={comment.myVote === 1} locked={locked} onPress={() => thread.vote(comment.id, 1)} />
          <VoteButton kind="down" count={comment.downvotes} active={comment.myVote === -1} locked={locked} onPress={() => thread.vote(comment.id, -1)} />
        </div>
        {comment.isMine && !confirming && (
          <button
            type="button"
            aria-label="Delete comment"
            onClick={() => setConfirming(true)}
            className="ml-auto min-h-11 cursor-pointer rounded-full px-3 text-sm font-medium text-ink-soft transition-colors
                       hover:bg-panel hover:text-brick focus-visible:outline-2 focus-visible:outline-brick"
          >
            Delete
          </button>
        )}
      </div>
      {confirming && (
        <div className="mt-2">
          <ConfirmPrompt label="Confirm comment delete" busy={deleting} onConfirm={confirmDelete} onCancel={() => setConfirming(false)}>
            Delete this comment?
          </ConfirmPrompt>
        </div>
      )}
    </li>
  );
}

/**
 * Today's comments for the selected hall and meal, newest first, one per row (SystemDesign.md #39).
 * Shown inside `CommentsSheet` on every screen size: the list scrolls and the box (with the alert for the
 * last failed post, vote or delete) is pinned at the bottom, like Instagram. The sheet supplies the heading.
 * @param props.thread State and actions from `useComments`.
 */
function Comments({ thread }: CommentsProps) {
  const list = thread.loading ? (
    <p className="py-3 text-center text-ink-soft">Loading comments...</p>
  ) : thread.loadFailed ? (
    <p className="py-3 text-center text-ink-soft">Couldn&apos;t load comments.</p>
  ) : thread.comments.length === 0 ? (
    <p className="py-3 text-center text-ink-soft">No comments yet. Be the first!</p>
  ) : (
    <ul className="grid gap-2.5">
      {thread.comments.map((c) => (
        <CommentCard key={c.id} comment={c} thread={thread} />
      ))}
    </ul>
  );

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-3">{list}</div>
      <div className="flex-none space-y-2 border-t border-line bg-cream-light px-4 pb-[max(12px,env(safe-area-inset-bottom))] pt-3">
        {thread.error && (
          <p role="alert" className="rounded-md bg-brick/10 px-3 py-2 text-sm font-medium text-brick">
            {thread.error}
          </p>
        )}
        <CommentBox onPost={thread.post} />
      </div>
    </div>
  );
}

export default Comments;
