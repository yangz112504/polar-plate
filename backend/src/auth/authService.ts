import bcrypt from "bcrypt";
import jwt from "jsonwebtoken";
import type { UserRepository } from "../users/userRepository";

/** bcrypt work factor. Matches the old app, so migrated hashes and new hashes behave alike. */
const SALT_ROUNDS = 10;
/** How long a login stays valid without using the app; using it renews the login (SystemDesign.md #60). */
const TOKEN_LIFETIME = "180d";
/** A token is renewed once it is this old, so at most about once a day instead of on every request. */
const RENEW_AFTER_SECONDS = 24 * 60 * 60;

/** What we put inside the JWT. */
export type TokenPayload = {
  userId: string;
  username: string;
  /** Must equal the user's `tokenVersion` in the DB. Absent on tokens issued before it existed (treated as 0). */
  tokenVersion?: number;
  /** When the token was issued, in seconds since 1970. Added by the JWT library. */
  iat?: number;
};

/** Thrown by `login` when the username/email is unknown or the password is wrong. */
export class LoginError extends Error {
  constructor(
    message: "User does not exist" | "Invalid credentials",
  ) {
    super(message);
    this.name = "LoginError";
  }
}

/** Thrown by `changePassword` when the request is refused for a reason the user can fix. */
export class PasswordChangeError extends Error {
  constructor(message: "Current password is incorrect" | "New password must be different from the current one") {
    super(message);
    this.name = "PasswordChangeError";
  }
}

/**
 * Builds the auth service: password hashing and JWT handling, kept out of the routes.
 * @param users User repository (injected).
 * @param secretKey Secret used to sign and verify JWTs; comes from env, never hard-coded.
 */
export function createAuthService(users: UserRepository, secretKey: string) {
  /** Signs a token for a user, valid for TOKEN_LIFETIME from now. */
  function signToken(user: { id: string; username: string; tokenVersion: number }): string {
    const payload: TokenPayload = { userId: user.id, username: user.username, tokenVersion: user.tokenVersion };
    return jwt.sign(payload, secretKey, { expiresIn: TOKEN_LIFETIME });
  }

  return {
    /**
     * Hashes the password, creates the user and returns a login token.
     * @throws UserAlreadyExistsError if the username or email is taken.
     */
    async register(input: { username: string; email: string; password: string }): Promise<string> {
      const password = await bcrypt.hash(input.password, SALT_ROUNDS);
      const user = await users.createUser({ username: input.username, email: input.email, password });
      return signToken(user);
    },

    /**
     * Checks credentials and returns a token.
     * @param input Either `username` or `email` (username wins if both are sent), plus `password`.
     * @throws LoginError for an unknown user or wrong password.
     */
    async login(input: { username?: string; email?: string; password: string }): Promise<string> {
      const user = input.username
        ? await users.findUserByUsername(input.username)
        : await users.findUserByEmail(input.email as string);
      if (!user) throw new LoginError("User does not exist");
      if (!(await bcrypt.compare(input.password, user.password))) throw new LoginError("Invalid credentials");
      return signToken(user);
    },

    /**
     * Changes a user's password after checking the current one. Bumping `tokenVersion` (done by the
     * repository) invalidates every token issued before, so the caller gets a fresh token back.
     * @param userId Id of the logged-in user.
     * @param input The current password and the new one (the new one's format is validated by the caller).
     * @returns A new token for the same user, carrying the bumped version.
     * @throws PasswordChangeError if the current password is wrong, the new one is the same, or another
     *   change went through while this one was being hashed (the password it checked is no longer current).
     * @throws Error if the user no longer exists (only possible if deleted mid-request).
     */
    async changePassword(userId: string, input: { currentPassword: string; newPassword: string }): Promise<string> {
      const user = await users.findUserById(userId);
      if (!user) throw new Error("User not found");
      if (!(await bcrypt.compare(input.currentPassword, user.password))) {
        throw new PasswordChangeError("Current password is incorrect");
      }
      if (input.newPassword === input.currentPassword) {
        throw new PasswordChangeError("New password must be different from the current one");
      }
      const hash = await bcrypt.hash(input.newPassword, SALT_ROUNDS);
      // Guarded by the hash we just checked: if a simultaneous request changed it first, the update
      // matches no row and this one loses instead of silently overwriting.
      const updated = await users.updatePasswordHash(userId, hash, user.password);
      if (!updated) {
        if (!(await users.findUserById(userId))) throw new Error("User not found");
        throw new PasswordChangeError("Current password is incorrect");
      }
      return signToken(updated);
    },

    /**
     * Renews a login that is in use (*sliding expiration*). Only call it after the token was checked, its
     * version included: a revoked token must never be exchanged for a new one.
     * @param payload The checked token's contents.
     * @param user The user it belongs to, as stored now.
     * @returns A new token, or null if the current one is less than a day old.
     */
    renewToken(payload: TokenPayload, user: { id: string; username: string; tokenVersion: number }): string | null {
      const ageSeconds = Date.now() / 1000 - (payload.iat ?? 0);
      return ageSeconds > RENEW_AFTER_SECONDS ? signToken(user) : null;
    },

    /**
     * Verifies a JWT's signature and expiry.
     * @returns The payload, or null if the token is invalid or expired.
     */
    verifyToken(token: string): TokenPayload | null {
      try {
        return jwt.verify(token, secretKey) as TokenPayload;
      } catch {
        return null;
      }
    },
  };
}
export type AuthService = ReturnType<typeof createAuthService>;
