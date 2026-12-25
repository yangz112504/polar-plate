/** Stands in for our own address while parsing. Any origin works: we only check that the path doesn't leave it. */
const OWN_ORIGIN = "https://own-site.invalid";

/**
 * Checks a "go here after logging in" value. It comes from the address bar, so anyone can craft it; without this
 * check a link to our login page could send people on to another site (*open redirect*, SystemDesign.md #50).
 * The browser's own URL parser decides what the value means, because it also resolves the tricks: a backslash
 * counts as a slash, tabs are dropped, and "/./" disappears.
 * @param value The raw `next` value, or null when there is none.
 * @returns The path (with its ? and # parts) if it is a page of this site other than login and register, else null.
 */
export function safeReturnPath(value: string | null): string | null {
  if (!value?.startsWith("/")) return null;
  let url: URL;
  try {
    url = new URL(value, OWN_ORIGIN);
  } catch {
    return null; // e.g. "//", which isn't a valid address
  }
  if (url.origin !== OWN_ORIGIN) return null;
  // "/.//evil.com" stays on our origin here, but its path is "//evil.com": another site once we navigate to it.
  if (url.pathname.startsWith("//")) return null;
  // Returning to these would ask someone who just logged in to do it again.
  if (/^\/(login|register)\/?$/.test(url.pathname)) return null;
  return url.pathname + url.search + url.hash;
}

/**
 * Builds the address of the login or register page, remembering where to go afterwards.
 * @param page The page to link to.
 * @param returnPath The page to return to; ignored when missing or unsafe.
 * @returns For example "/login?next=%2Fpeople%2F42", or just "/login".
 */
export function withNext(page: "/login" | "/register", returnPath: string | null): string {
  const safe = safeReturnPath(returnPath);
  return safe ? `${page}?next=${encodeURIComponent(safe)}` : page;
}

/**
 * The login address that brings the user back to the page they are on now.
 * @returns See `withNext`.
 * Side effects: none, but it reads `window.location`, so only call it in the browser.
 */
export function loginPathFromHere(): string {
  const { pathname, search, hash } = window.location;
  return withNext("/login", `${pathname}${search}${hash}`);
}
