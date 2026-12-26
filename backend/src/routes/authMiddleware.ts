import type { NextFunction, Request, Response } from "express";
import { z } from "zod";
import type { AuthService } from "../auth/authService";
import type { UserRepository } from "../users/userRepository";

/** Response header that carries a renewed login token. The frontend's `authFetch` saves it. */
export const RENEWED_TOKEN_HEADER = "X-Renewed-Token";

/** The user a request belongs to, loaded fresh from the DB by `requireAuth` (never includes the password hash). */
export type AuthedUser = {
  userId: string;
  username: string;
  email: string;
  tokenVersion: number;
  bio: string | null;
  createdAt: Date;
};
/** Express request after `requireAuth` has run. */
export type AuthedRequest = Request & { user: AuthedUser };

/**
 * Reads the logged-in user's id, which `requireAuth` put on the request. Goes through `unknown`
 * because routes with `:params` have a narrower request type than `AuthedRequest`.
 * @param req The Express request of a route behind `requireAuth`.
 */
export function callerId(req: object): string {
  return (req as unknown as AuthedRequest).user.userId;
}

/**
 * Builds middleware that requires a valid `Authorization: Bearer <jwt>` header.
 * Responds 401 if the header is missing and 403 if the token is invalid, expired or revoked.
 * A token is revoked when its user no longer exists or its `tokenVersion` claim differs from the
 * user's row (the version is bumped on password change). This costs one primary-key lookup per request.
 * On success it stores the user on `req.user`, read from the DB so it is never stale; routes like GET /me
 * reuse it instead of looking the user up a second time.
 * If the token is more than a day old, the response also carries a new one (RENEWED_TOKEN_HEADER).
 * Every response, refusals included, tells the browser not to store it.
 * @param auth The auth service used to verify and renew tokens.
 * @param users The user repository used to check the token against the current user row.
 */
export function createRequireAuth(auth: AuthService, users: UserRepository) {
  return async (req: Request, res: Response, next: NextFunction): Promise<void> => {
    // Everything behind a login is about one person. A browser keeps answers per address, not per user, so without
    // this it could hand one user's answer, renewed token included, to the next user of the same browser.
    res.set("Cache-Control", "no-store");
    const header = req.headers.authorization;
    if (!header?.startsWith("Bearer ")) {
      res.status(401).json({ message: "No token provided" });
      return;
    }
    const payload = auth.verifyToken(header.split(" ")[1]);
    // Old tokens from the Mongo era carry a non-uuid userId, which would make the uuid column query throw.
    if (!payload || !z.uuid().safeParse(payload.userId).success) {
      res.status(403).json({ message: "Invalid or expired token" });
      return;
    }
    const user = await users.findSessionUserById(payload.userId);
    // `?? 0`: tokens issued before tokenVersion existed keep working until the first password change.
    if (!user || (payload.tokenVersion ?? 0) !== user.tokenVersion) {
      res.status(403).json({ message: "Invalid or expired token" });
      return;
    }
    const renewed = auth.renewToken(payload, user);
    if (renewed) res.set(RENEWED_TOKEN_HEADER, renewed);
    (req as AuthedRequest).user = {
      userId: user.id,
      username: user.username,
      email: user.email,
      tokenVersion: user.tokenVersion,
      bio: user.bio,
      createdAt: user.createdAt,
    };
    next();
  };
}
