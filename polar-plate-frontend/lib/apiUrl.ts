/**
 * The backend's address, without a slash at the end. The only place that reads it. Next.js copies the value into
 * the browser code while building, so after changing it on Vercel the site must be deployed again.
 */
export const API_URL = (process.env.NEXT_PUBLIC_API_URL ?? "").replace(/\/+$/, "");
