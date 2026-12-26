import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { Fraunces, Public_Sans } from "next/font/google";
import { ToastContainer } from "react-toastify";
import InstallProvider from "@/components/install/InstallProvider";
import "react-toastify/dist/ReactToastify.css";
import "./globals.css";

// Headings use Fraunces; everything you read uses Public Sans (copied from the "1 Hubbard" canvas boards).
const fraunces = Fraunces({
  variable: "--font-fraunces",
  subsets: ["latin"],
  weight: ["600", "800"],
});

const publicSans = Public_Sans({
  variable: "--font-public-sans",
  subsets: ["latin"],
  weight: ["400", "500", "600"],
});

export const metadata: Metadata = {
  title: "The Polar Plate",
  description: "Rate Bowdoin Dining Hall meals",
  // For iPhones, which take the name and icon of an installed app from these tags (the rest is in app/manifest.ts).
  appleWebApp: { title: "Polar Plate" },
  icons: { apple: "/icons/apple-touch-icon.png" },
};

export const viewport: Viewport = {
  themeColor: "#9B2822", // brick, for the phone's status bar
  // Uses the whole screen and tells CSS how much the notch and home bar cover (env(safe-area-inset-*), otherwise 0).
  viewportFit: "cover",
};

/** Root layout: fonts, global styles, the saved install prompt and the toast container shared by every page. */
export default function RootLayout({ children }: { children: ReactNode }) {
  return (
    // The font variables must be on <html>: globals.css builds --font-heading and --font-sans from them at the
    // root, and a variable set on <body> is not visible there (every page then falls back to the system font).
    <html lang="en" className={`${fraunces.variable} ${publicSans.variable}`}>
      {/* The side padding keeps the page clear of the notch when a phone is on its side; it is 0 everywhere else. */}
      <body className="pl-[env(safe-area-inset-left)] pr-[env(safe-area-inset-right)] antialiased">
        <InstallProvider>{children}</InstallProvider>
        <ToastContainer
          position="top-center"
          autoClose={2500}
          hideProgressBar={false}
          newestOnTop={true}
          closeOnClick
          pauseOnHover
          draggable
        />
      </body>
    </html>
  );
}
