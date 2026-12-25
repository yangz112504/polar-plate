import { z } from "zod";

/**
 * The `:userId` part of a URL. Lowercased, so that comparing it with the caller's own id works however the
 * id was typed.
 */
export const userIdParam = z.object({ userId: z.uuid().toLowerCase() });
/** The 400 answer when it is not a uuid. */
export const INVALID_USER_ID = { message: "Invalid user id" };
