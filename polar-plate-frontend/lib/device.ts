/**
 * Tells which kind of phone the page is open on, from how the browser introduces itself (the *user agent*).
 * The screen width can't answer this: a narrow window on a computer would count as a phone, and the steps
 * for adding the app differ between iPhone and Android. Only call it in the browser, not on the server.
 * @returns "iphone", "android", or null for computers and tablets.
 */
export function phoneKind(): "iphone" | "android" | null {
  const { userAgent } = navigator;
  if (/iPhone|iPod/.test(userAgent)) return "iphone";
  // Android tablets leave out "Mobile".
  if (/Android.+Mobile/.test(userAgent)) return "android";
  return null;
}

/**
 * Tells whether the page runs inside the installed app instead of a browser tab. Only call it in the browser.
 * @returns True when it was opened from the home screen icon, so there is no browser bar.
 */
export function isInstalledApp(): boolean {
  return window.matchMedia("(display-mode: standalone)").matches;
}
