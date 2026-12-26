"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import BackButton from "@/components/shared/BackButton";
import BrickPattern from "@/components/shared/BrickPattern";
import PolarBearMark from "@/components/shared/PolarBearMark";
import UserBadge from "@/components/shared/UserBadge";
import { useLogout } from "@/lib/useLogout";

interface ProfileShellProps {
  /** The page's main heading. Leave out when the content brings its own, like the username on a profile. */
  title?: string;
  /** Where Back goes when there is no previous page; the menu by default. */
  backFallback?: string;
  /**
   * On phones, pins Back (arrow only) to the top left, on the same line as the start of the content. The content
   * must keep its first line clear of it: at least 44px high, with 44px free on the left.
   */
  backBesideContent?: boolean;
  /** Passed to the account menu: change it to refresh the unread count. */
  refreshKey?: number;
  /** Change it to load the account menu's user again, e.g. after a rename. */
  accountKey?: string;
  /** A narrower column, for pages with only forms. */
  narrow?: boolean;
  children: ReactNode;
}

/**
 * The frame of a profile page: the brick header with the logo and account menu, a Back button, the title, and
 * the page's content below. Logging out removes the saved token and goes to /login.
 */
function ProfileShell({ title, backFallback, backBesideContent = false, refreshKey, accountKey, narrow = false, children }: ProfileShellProps) {
  const logout = useLogout();

  return (
    <div className="min-h-dvh bg-cream text-ink">
      <header className="relative bg-brick px-5 py-4 text-cream lg:px-12 lg:py-[18px]">
        <BrickPattern />
        <div className="relative mx-auto flex max-w-[1120px] items-center justify-between">
          <Link
            href="/dashboard"
            className="flex items-center gap-2.5 rounded-md focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cream lg:gap-3"
          >
            <PolarBearMark className="h-11 w-11 lg:h-13 lg:w-13" />
            <span className="font-heading text-xl font-extrabold lg:text-[26px]">The Polar Plate</span>
          </Link>
          <UserBadge key={accountKey} onLogout={logout} refreshKey={refreshKey} />
        </div>
      </header>
      <main className={`relative mx-auto space-y-6 px-4 py-8 md:py-12 ${narrow ? "max-w-xl" : "max-w-2xl"}`}>
        {/* No `top`: it stays at the height it would have had anyway, while the content moves up beside it. */}
        <div className={backBesideContent ? "max-sm:absolute max-sm:left-4" : undefined}>
          <BackButton fallback={backFallback} arrowOnPhones={backBesideContent} />
          {title && <h1 className="mt-3 text-4xl font-semibold text-brick">{title}</h1>}
        </div>
        {children}
      </main>
    </div>
  );
}

export default ProfileShell;
