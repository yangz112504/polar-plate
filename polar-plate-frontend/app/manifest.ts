import type { MetadataRoute } from "next";

/**
 * The web app manifest (SystemDesign.md #51): tells a phone how to install the site on its home screen.
 * Next.js serves it at /manifest.webmanifest and links to it from every page.
 * The icons in `public/icons/` were made once from `PolarBearMark`; make them again if the bear changes.
 * @returns The app's name, colors, icons and first page. Someone who is logged out is sent on to /login by the dashboard.
 */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "The Polar Plate",
    short_name: "Polar Plate", // the text under the icon, where long names are cut off
    description: "Rate Bowdoin Dining Hall meals",
    start_url: "/dashboard",
    display: "standalone", // its own window, without the browser bar
    theme_color: "#9B2822", // brick
    background_color: "#F6F0E4", // cream, shown for a moment while the app starts
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png" },
      // Android cuts this one into its own shape (often a circle), so the bear is smaller, with more brick around it.
      { src: "/icons/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
