import type { FriendRepository, Relation } from "./friendRepository";

/** How a viewer stands to the owner of some private data; "self" when they are the same person. */
export type ViewerRelation = Relation | "self";

/**
 * Finds how the viewer stands to the owner.
 * @param friends Friend repository.
 * @param viewer The logged-in user (from the token).
 * @param owner The user whose data is asked for.
 * @returns "self" without a query for your own data, otherwise the relation ("none" also for an unknown owner).
 */
export async function relationOf(friends: FriendRepository, viewer: string, owner: string): Promise<ViewerRelation> {
  return viewer === owner ? "self" : friends.relationTo(viewer, owner);
}

/**
 * The one rule for friends-only data (history, streak, friends list, comments on ratings): your own, or a
 * friend's. Every route that sends such data must ask this, so there is a single privacy rule to get right.
 * @param relation The viewer's relation to the owner, from `relationOf`.
 */
export function maySeeAll(relation: ViewerRelation): boolean {
  return relation === "self" || relation === "friends";
}

/**
 * The refusal for anyone who is not a friend. Sent with 404, not 403, because the frontend treats every 403
 * as a bad login and logs the user out. Data that doesn't exist gets the same answer.
 */
export const FRIENDS_ONLY = { message: "Only friends can see this" };
