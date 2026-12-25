import { Router, type RequestHandler } from "express";
import { z } from "zod";
import { commentBody, commentErrorMessage } from "../comments/commentBody";
import { MAX_MENTIONS, parseMentions } from "../comments/parseMentions";
import { FRIENDS_ONLY, maySeeAll, relationOf } from "../friends/access";
import type { FriendRepository } from "../friends/friendRepository";
import type { RatingComment, RatingCommentRepository } from "../ratings/ratingCommentRepository";
import { callerId } from "./authMiddleware";
import { createCommentLimiter } from "./commentLimiter";

const ratingIdParam = z.object({ ratingId: z.uuid() });
const commentIdParam = z.object({ commentId: z.uuid() });
// parentId is the comment being replied to; leave it out for a top comment.
const postBody = z.object({ ratingId: z.uuid(), body: commentBody, parentId: z.uuid().optional() });

/** Same answer for "not allowed" and "doesn't exist", so nobody can probe for comments they can't see. */
const NOT_FOUND = { message: "Comment not found" };

/**
 * Shapes a comment for the API: the author as an object, like the campus comments, plus what this viewer may do.
 * @param comment Comment from the repository.
 * @param viewerId The caller's user id.
 * @param ownerId The rating's owner, who may delete any comment on it.
 * @param replies The comment's replies, already in API shape. Every comment has the field (empty for a reply).
 */
function toJson(comment: RatingComment, viewerId: string, ownerId: string, replies: object[] = []) {
  const isMine = comment.authorId === viewerId;
  return {
    id: comment.id,
    parentId: comment.parentId,
    body: comment.body,
    createdAt: comment.createdAt,
    author: { id: comment.authorId, username: comment.username },
    isMine,
    canDelete: isMine || ownerId === viewerId,
    replies,
  };
}

/**
 * Builds the routes for comments on a rating (Step 14, SystemDesign.md #46). Only the rating's owner and that
 * person's friends may read or write them. The server checks the friendship on every request, so unfriending
 * takes effect at once. Refusals are 404, never 403 (see `FRIENDS_ONLY`).
 * @param deps.ratingComments Repository of these comments.
 * @param deps.friends Friend repository, for the friendship check when deleting.
 * @param deps.requireAuth Middleware that rejects requests without a valid token.
 */
export function createRatingCommentRoutes(deps: {
  ratingComments: RatingCommentRepository;
  friends: FriendRepository;
  requireAuth: RequestHandler;
}): Router {
  const router = Router();
  router.use("/api/rating-comments", deps.requireAuth);

  // The comments on one rating with their replies, oldest first, and `people`: who can read them and so be tagged.
  router.get("/api/rating-comments/:ratingId", async (req, res) => {
    const params = ratingIdParam.safeParse(req.params);
    if (!params.success) {
      res.status(400).json({ message: "Invalid rating id" });
      return;
    }
    const { ratingId } = params.data;
    const me = callerId(req);
    // Sent together so the wait is one round trip instead of three. The comments and names are private: nothing of
    // them may be sent before the check below.
    const [access, threads, readers] = await Promise.all([
      deps.ratingComments.findRatingAccess(ratingId, me),
      deps.ratingComments.list(ratingId),
      deps.ratingComments.listReaders(ratingId),
    ]);
    if (!access?.allowed) {
      res.status(404).json(FRIENDS_ONLY);
      return;
    }
    const owner = access.ownerId;
    res.json({
      comments: threads.map((t) => toJson(t, me, owner, t.replies.map((r) => toJson(r, me, owner)))),
      people: readers.map((p) => ({ id: p.id, username: p.username, isMe: p.id === me })),
    });
  });

  // Comment on a rating, or reply to a comment (with parentId), whatever day the meal was.
  router.post("/api/rating-comments", createCommentLimiter(), async (req, res) => {
    const parsed = postBody.safeParse(req.body);
    if (!parsed.success) {
      res.status(400).json({ message: commentErrorMessage(parsed.error, "Valid rating id and comment required") });
      return;
    }
    const { ratingId, body, parentId } = parsed.data;
    if (parseMentions(body).length > MAX_MENTIONS) {
      res.status(400).json({ message: `You can tag at most ${MAX_MENTIONS} people in one comment` });
      return;
    }
    const me = callerId(req);
    const access = await deps.ratingComments.findRatingAccess(ratingId, me);
    if (!access?.allowed) {
      res.status(404).json(FRIENDS_ONLY);
      return;
    }
    const created = await deps.ratingComments.add({ ratingId, authorId: me, body, parentId: parentId ?? null });
    if (!created) {
      // The parent isn't on this rating, or the rating was deleted just now.
      res.status(404).json(parentId ? NOT_FOUND : FRIENDS_ONLY);
      return;
    }
    res.status(201).json(toJson(created, me, access.ownerId));
  });

  // Delete your own comment, or any comment on your own rating.
  router.delete("/api/rating-comments/:commentId", async (req, res) => {
    const params = commentIdParam.safeParse(req.params);
    if (!params.success) {
      res.status(400).json({ message: "Invalid comment id" });
      return;
    }
    const { commentId } = params.data;
    const me = callerId(req);
    const people = await deps.ratingComments.findCommentPeople(commentId);
    // An author who was unfriended has lost access, also to their own comments; the owner can still delete them.
    const allowed =
      people !== null &&
      (people.authorId === me || people.ratingOwnerId === me) &&
      maySeeAll(await relationOf(deps.friends, me, people.ratingOwnerId));
    if (!allowed || !(await deps.ratingComments.remove(commentId))) {
      res.status(404).json(NOT_FOUND);
      return;
    }
    res.json({ id: commentId, deleted: true });
  });

  return router;
}
