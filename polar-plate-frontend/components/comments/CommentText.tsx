import Link from "next/link";
import { splitMentions } from "@/lib/mentions";

interface CommentTextProps {
  body: string;
  /** User id by username, for everyone who can be tagged in this comment. */
  taggable: ReadonlyMap<string, string>;
}

/**
 * The text of a comment, with each @tag as a bold link to that person's profile. An @ with any other name is
 * plain text. Used for campus comments and for comments on ratings.
 */
function CommentText({ body, taggable }: CommentTextProps) {
  return (
    // Plain text only (React escapes it), never HTML. pre-wrap keeps line breaks. overflow-wrap:anywhere (not
    // Tailwind's break-words) also shrinks the card's minimum width, so one long word can't stretch it.
    <p className="mt-0.5 whitespace-pre-wrap text-[15px] leading-snug text-ink [overflow-wrap:anywhere]">
      {splitMentions(body).map((part, i) => {
        const taggedId = part.isMention ? taggable.get(part.text.slice(1)) : undefined;
        if (!taggedId) return part.text;
        return (
          <Link
            key={i}
            href={`/people/${taggedId}`}
            className="font-semibold underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-brick"
          >
            {part.text}
          </Link>
        );
      })}
    </p>
  );
}

export default CommentText;
