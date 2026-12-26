import Link from "next/link";
import CommentText from "@/components/comments/CommentText";
import Avatar from "@/components/shared/Avatar";
import { relativeTime } from "@/lib/relativeTime";

interface CommentContentProps {
  comment: { author: { id: string; username: string }; isMine: boolean; createdAt: string; body: string };
  /** User id by username, for everyone who can be tagged in this comment. */
  taggable: ReadonlyMap<string, string>;
}

/**
 * What a comment says and who wrote it: avatar, name (a link to the profile), "You" tag, time and text. Used for
 * campus comments and for comments on ratings; the buttons below differ, so each brings its own.
 */
function CommentContent({ comment, taggable }: CommentContentProps) {
  const { author } = comment;
  return (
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
  );
}

export default CommentContent;
