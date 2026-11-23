/**
 * `fetch` for routes that need a login. Adds `Authorization: Bearer <saved token>` and, if the server
 * answers 403 (the backend's "this token is invalid, expired or revoked", e.g. the password was changed
 * on another device), removes the saved token and sends the browser to /login so nobody is left on a
 * page whose requests all fail. Every other status (400, 401, 409, 429, 500...) is handed back untouched
 * for the caller to deal with.
 * @param input The URL to request.
 * @param init Normal fetch options; any `Authorization` header passed here is replaced.
 * @returns The response (also on 403, right before the redirect starts).
 * @throws Whatever `fetch` throws (e.g. a network failure); the token is kept in that case.
 * Side effects: reads and may remove `authToken` in localStorage; may navigate to /login.
 */
export async function authFetch(input: string, init: RequestInit = {}): Promise<Response> {
  const res = await fetch(input, {
    ...init,
    headers: { ...(init.headers as Record<string, string> | undefined), Authorization: `Bearer ${localStorage.getItem("authToken")}` },
  });
  if (res.status === 403) {
    localStorage.removeItem("authToken");
    // A full navigation (not router.push) so this works from any component and drops all in-memory state.
    window.location.assign("/login");
  }
  return res;
}
