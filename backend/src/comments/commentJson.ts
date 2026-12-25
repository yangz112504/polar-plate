import type { CommentRow, ThreadRow } from "./commentRepository";

/**
 * Shapes a comment for the API: the author as an object (their id is needed for the avatar color,
 * SystemDesign.md #30/#39), who is tagged (to link the tags), plus `isMine` for the viewer.
 * @param row Comment from the repository.
 * @param viewerId The caller's user id.
 * @param replies The comment's replies, already in API shape. Every comment has the field (empty for a
 * reply or a new comment), so clients handle one shape.
 */
export function commentJson(row: CommentRow, viewerId: string, replies: object[] = []) {
  return {
    id: row.id,
    parentId: row.parentId,
    body: row.body,
    createdAt: row.createdAt,
    author: { id: row.authorId, username: row.username },
    mentions: row.mentions,
    upvotes: row.upvotes,
    downvotes: row.downvotes,
    myVote: row.myVote,
    isMine: row.authorId === viewerId,
    replies,
  };
}

/**
 * Shapes a top comment together with its replies for the API.
 * @param thread Top comment with replies, from the repository.
 * @param viewerId The caller's user id.
 */
export function threadJson(thread: ThreadRow, viewerId: string) {
  return commentJson(thread, viewerId, thread.replies.map((reply) => commentJson(reply, viewerId)));
}
