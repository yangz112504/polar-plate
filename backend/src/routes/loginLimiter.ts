import type { Request, RequestHandler } from "express";
import { ipKeyGenerator, rateLimit } from "express-rate-limit";

const WINDOW_MS = 60 * 60 * 1000;
/** Failed logins per hour for one account from one address. */
const ACCOUNT_LIMIT = 10;
/** Failed logins per hour from one address, over all accounts. Loose, because a whole dorm can share an address. */
const ADDRESS_LIMIT = 100;

/**
 * Names the address a request comes from. `ipKeyGenerator` groups IPv6 addresses by network: one home gets
 * a huge number of them, so counting each apart would make the limit easy to dodge.
 * @param req The login request.
 */
function addressOf(req: Request): string {
  return ipKeyGenerator(req.ip ?? "");
}

/**
 * Names the account a login is for, together with the address. The body isn't validated yet at this point, so
 * anything that isn't text counts as empty; the route refuses such a request, and then it isn't counted.
 * @param req The login request.
 */
function accountAndAddressOf(req: Request): string {
  const { username, email } = (req.body ?? {}) as { username?: unknown; email?: unknown };
  // Same choice as the login itself: the username wins, and emails ignore letter case.
  const account = typeof username === "string" && username ? username : typeof email === "string" ? email.toLowerCase() : "";
  return JSON.stringify([addressOf(req), account]);
}

/**
 * Builds the limits on guessing passwords at the login route (SystemDesign.md #59). Only wrong logins (401)
 * count. The account is counted together with the address, so a stranger elsewhere can't lock someone out, and
 * one student's typos don't block the others on the same wifi. Each call makes its own counters. In memory:
 * they reset on restart and aren't shared between servers; at scale use a shared store such as Redis.
 * Behind a host's proxy, Express's "trust proxy" setting must be right, or everyone seems to have one address.
 * @returns Two middlewares, to run in this order; each answers 429 with a message once its limit is reached.
 */
export function createLoginLimiters(): RequestHandler[] {
  const shared = {
    windowMs: WINDOW_MS,
    skipSuccessfulRequests: true,
    requestWasSuccessful: (_req: unknown, res: { statusCode: number }) => res.statusCode !== 401,
    standardHeaders: true,
    legacyHeaders: false,
    message: { message: "Too many failed logins. Try again in an hour." },
  };
  return [
    rateLimit({ ...shared, limit: ADDRESS_LIMIT, keyGenerator: addressOf }),
    rateLimit({ ...shared, limit: ACCOUNT_LIMIT, keyGenerator: accountAndAddressOf }),
  ];
}
