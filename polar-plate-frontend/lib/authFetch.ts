import { jwtDecode } from "jwt-decode";
import { API_URL } from "@/lib/apiUrl";
import { loginPathFromHere } from "@/lib/returnPath";

/**
 * Checks that two login tokens belong to the same user, so a renewal can never switch accounts. Only reads
 * the tokens; whether they are genuine is for the server to check.
 * @param a One token.
 * @param b The other token.
 * @returns False too if either one can't be read.
 */
function sameUser(a: string, b: string): boolean {
  try {
    const userId = jwtDecode<{ userId?: string }>(a).userId;
    return userId !== undefined && userId === jwtDecode<{ userId?: string }>(b).userId;
  } catch {
    return false;
  }
}

/**
 * `fetch` for routes that need a login. Adds `Authorization: Bearer <saved token>` and, if the server
 * answers 403 (the backend's "this token is invalid, expired or revoked", e.g. the password was changed
 * on another device), removes the saved token and sends the browser to /login so nobody is left on a
 * page whose requests all fail; logging in brings them back to that page. If a newer token was saved while the request was on its way (the password
 * was just changed in this browser), the 403 is about the old token and nothing happens. Every other status (400, 401, 409, 429, 500...) is handed back untouched
 * for the caller to deal with.
 * A login that is in use gets renewed: the server then sends a new token in the X-Renewed-Token header, which
 * is saved here, unless the saved token changed meanwhile (logged out, or a new password)
 * or the new one belongs to somebody else. Answers never come from or go to the browser's cache, which doesn't
 * know users apart.
 * @param path The API path to request, e.g. "/api/friends"; the backend's address is added here.
 * @param init Normal fetch options; any `Authorization` header or `cache` option passed here is replaced.
 * @returns The response (also on 403, right before the redirect starts).
 * @throws Whatever `fetch` throws (e.g. a network failure); the token is kept in that case.
 * Side effects: reads and may replace or remove `authToken` in localStorage; may navigate to /login.
 */
export async function authFetch(path: string, init: RequestInit = {}): Promise<Response> {
  const token = localStorage.getItem("authToken");
  const res = await fetch(`${API_URL}${path}`, {
    ...init,
    cache: "no-store",
    headers: { ...(init.headers as Record<string, string> | undefined), Authorization: `Bearer ${token}` },
  });
  // `?.`: the simple fake responses in tests have no headers.
  const renewed = res.headers?.get("X-Renewed-Token");
  if (renewed && token && localStorage.getItem("authToken") === token && sameUser(renewed, token)) localStorage.setItem("authToken", renewed);
  if (res.status === 403 && localStorage.getItem("authToken") === token) {
    localStorage.removeItem("authToken");
    // A full navigation (not router.push) so this works from any component and drops all in-memory state.
    window.location.assign(loginPathFromHere());
  }
  return res;
}
