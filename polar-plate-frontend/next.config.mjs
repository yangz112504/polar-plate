import { PHASE_PRODUCTION_BUILD } from "next/constants.js";

/**
 * Next.js settings. Stops a production build without the backend's address: it is copied into the browser code
 * while building, so the site would otherwise go live with every request failing.
 * @param {string} phase What Next.js is doing (dev server, build...).
 * @returns {import('next').NextConfig}
 */
export default function nextConfig(phase) {
  if (phase === PHASE_PRODUCTION_BUILD && !process.env.NEXT_PUBLIC_API_URL) {
    throw new Error("NEXT_PUBLIC_API_URL must be set to the backend's address, e.g. https://api.polarplate.me");
  }
  return {};
}
