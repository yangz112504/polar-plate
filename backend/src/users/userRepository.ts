import { and, desc, eq, ne, sql } from "drizzle-orm";
import type { Db } from "../db/client";
import { users } from "../db/schema";
import { isFriendOf } from "../friends/isFriendOf";
import { USERNAME_PATTERN } from "./credentialRules";

export type User = {
  id: string;
  username: string;
  email: string;
  password: string;
  /** Bumped when the password changes; tokens carrying an older value are rejected. */
  tokenVersion: number;
  /** Null when the user wrote none. */
  bio: string | null;
  createdAt: Date;
};
/** What a request needs to know about its user: everything except the password hash. */
export type SessionUser = Omit<User, "password">;
/** `password` is the bcrypt hash, never plaintext. */
export type NewUser = { username: string; email: string; password: string };

/** Thrown when a username or email is already taken. */
export class UserAlreadyExistsError extends Error {
  constructor(message = "User already exists") {
    super(message);
    this.name = "UserAlreadyExistsError";
  }
}

/** Postgres error code for a unique-constraint violation. */
const UNIQUE_VIOLATION = "23505";

/**
 * Checks whether an error (or the error it wraps) is a Postgres unique violation.
 * Drizzle wraps driver errors, so the code may be on `error.cause`.
 */
export function isUniqueViolation(error: unknown): boolean {
  const e = error as { code?: string; cause?: { code?: string } };
  return e?.code === UNIQUE_VIOLATION || e?.cause?.code === UNIQUE_VIOLATION;
}

/**
 * Builds the user data-access object.
 * @param db Drizzle handle (injected so tests and production can use different databases).
 */
export function createUserRepository(db: Db) {
  /** Runs a lookup by one column and returns the first row or null. */
  async function findOne(where: ReturnType<typeof eq>): Promise<User | null> {
    const rows = await db.select().from(users).where(where).limit(1);
    return rows[0] ?? null;
  }

  return {
    /**
     * Inserts a user. The email is lowercased so lookups are case-insensitive.
     * @returns The created user.
     * @throws UserAlreadyExistsError if username or email is taken.
     */
    async createUser(input: NewUser): Promise<User> {
      try {
        const [row] = await db
          .insert(users)
          .values({ ...input, email: input.email.toLowerCase() })
          .returning();
        return row;
      } catch (error) {
        if (isUniqueViolation(error)) throw new UserAlreadyExistsError();
        throw error;
      }
    },
    /** @returns The user with this id, or null. */
    findUserById: (id: string) => findOne(eq(users.id, id)),
    /**
     * Looks a user up for the per-request auth check. Unlike `findUserById` it never loads the password
     * hash, so the hash cannot leak through a handler that returns `req.user` by mistake.
     * @returns The user without the hash, or null.
     */
    async findSessionUserById(id: string): Promise<SessionUser | null> {
      const [row] = await db
        .select({
          id: users.id,
          username: users.username,
          email: users.email,
          tokenVersion: users.tokenVersion,
          bio: users.bio,
          createdAt: users.createdAt,
        })
        .from(users)
        .where(eq(users.id, id))
        .limit(1);
      return row ?? null;
    },
    /** @returns The user with this username, or null. */
    findUserByUsername: (username: string) => findOne(eq(users.username, username)),
    /** @returns The user with this email (matched case-insensitively), or null. */
    findUserByEmail: (email: string) => findOne(eq(users.email, email.toLowerCase())),

    /**
     * Finds users whose name starts with `prefix` (any case), for the @mention autocomplete and the People tab. Uses
     * `starts_with` rather than LIKE because `_` is allowed in usernames but is a wildcard in LIKE. Reads the
     * whole table: fine for one campus; with many more users, add an index on lower(username).
     * Older accounts can have names that break today's username rule. Tags must leave them out, because
     * "@john.smith" would be read as "@john" and notify the wrong person; the People tab must find them.
     * @param prefix Start of a username (validated by the caller).
     * @param callerId The user searching: left out of the results, and their friends come first.
     * @param taggableOnly False to include those older names.
     * @returns At most 5 users, friends A-Z and then everyone else A-Z: id, username and whether they are an accepted friend.
     */
    async searchByPrefix(
      prefix: string,
      callerId: string,
      taggableOnly = true,
    ): Promise<{ id: string; username: string; isFriend: boolean }[]> {
      const isFriend = isFriendOf(callerId, users.id);
      return db
        .select({ id: users.id, username: users.username, isFriend })
        .from(users)
        .where(
          and(
            sql`starts_with(lower(${users.username}), lower(${prefix}))`,
            taggableOnly ? sql`${users.username} ~ ${USERNAME_PATTERN.source}` : undefined, // and() skips undefined
            ne(users.id, callerId),
          ),
        )
        .orderBy(desc(isFriend), users.username)
        .limit(5);
    },

    /**
     * Renames a user. Does not revoke their tokens (the username is not what a token's validity rests on).
     * @param id The user's id.
     * @param username The new username (validated by the caller).
     * @returns The updated user, or null if no such user.
     * @throws UserAlreadyExistsError if another user already has this username.
     */
    async updateUsername(id: string, username: string): Promise<User | null> {
      try {
        const [row] = await db.update(users).set({ username }).where(eq(users.id, id)).returning();
        return row ?? null;
      } catch (error) {
        if (isUniqueViolation(error)) throw new UserAlreadyExistsError();
        throw error;
      }
    },

    /**
     * Saves or clears a user's bio.
     * @param id The user's id.
     * @param bio The new bio (validated by the caller), or null for none.
     */
    async updateBio(id: string, bio: string | null): Promise<void> {
      await db.update(users).set({ bio }).where(eq(users.id, id));
    },

    /**
     * Stores a new password hash and bumps `tokenVersion`, which invalidates every token issued before.
     * The bump is done in SQL (`token_version + 1`) so two simultaneous changes cannot lose an increment.
     * @param id The user's id.
     * @param passwordHash A bcrypt hash, never plaintext.
     * @param expectedHash The hash the caller verified the current password against. The update only
     *   applies if the stored hash is still this one, so two simultaneous changes cannot both succeed.
     * @returns The updated user, or null if no such user or the stored hash changed in the meantime.
     */
    async updatePasswordHash(id: string, passwordHash: string, expectedHash: string): Promise<User | null> {
      const [row] = await db
        .update(users)
        .set({ password: passwordHash, tokenVersion: sql`${users.tokenVersion} + 1` })
        .where(and(eq(users.id, id), eq(users.password, expectedHash)))
        .returning();
      return row ?? null;
    },
  };
}
export type UserRepository = ReturnType<typeof createUserRepository>;
