'use client';

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import BrickPattern from "@/components/BrickPattern";
import PolarBearMark from "@/components/PolarBearMark";
import RatingHistory from "@/components/profile/RatingHistory";
import StreakCard from "@/components/profile/StreakCard";
import UserBadge from "@/components/UserBadge";
import withAuth from "@/components/withAuth";
import { authFetch } from "@/lib/authFetch";

/**
 * Rating history: every meal the user rated, with a 3-dot menu per row. Same brick header as the other
 * pages (with the account menu). The list itself lives in `RatingHistory`.
 */
function HistoryPage() {
  const router = useRouter();
  const [username, setUsername] = useState<string | null>(null);
  // Bumped when a rating is deleted, so the streak card re-fetches (a delete can break the streak).
  const [streakKey, setStreakKey] = useState(0);
  const frontEndUrl = process.env.NEXT_PUBLIC_FRONTEND_URL;

  // The badge loads its own user; this only exists to give the badge a stable key once the name is known.
  useEffect(() => {
    let cancelled = false;
    /**
     * Loads the logged-in user's name from GET /api/users/me and stores it (ignored if the page has
     * already unmounted). A failure is only logged: the page still works without it.
     */
    async function load() {
      try {
        const res = await authFetch(`${frontEndUrl}/api/users/me`);
        const data = await res.json();
        if (res.ok && !cancelled) setUsername(data.user.username);
      } catch (err) {
        console.error("Error loading account:", err instanceof Error ? err.message : err);
      }
    }
    load();
    return () => {
      cancelled = true;
    };
  }, [frontEndUrl]);

  const handleLogout = () => {
    localStorage.removeItem("authToken");
    router.replace("/login");
  };

  return (
    <div className="min-h-dvh bg-cream text-ink">
      <header className="relative bg-brick px-5 py-4 text-cream lg:px-12 lg:py-[18px]">
        <BrickPattern />
        <div className="relative mx-auto flex max-w-[1120px] items-center justify-between">
          <Link
            href="/dashboard"
            className="flex items-center gap-2.5 rounded-md focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cream lg:gap-3"
          >
            <PolarBearMark className="h-9 w-9 lg:h-11 lg:w-11" />
            <span className="font-heading text-xl font-extrabold lg:text-[26px]">The Polar Plate</span>
          </Link>
          <UserBadge key={username ?? ""} onLogout={handleLogout} />
        </div>
      </header>

      <main className="mx-auto max-w-2xl space-y-6 px-4 py-8 md:py-12">
        <div>
          <Link href="/dashboard" className="text-sm font-medium text-brick underline-offset-2 hover:underline">
            &larr; Back to the menu
          </Link>
          <h1 className="mt-3 text-4xl font-semibold text-brick">History</h1>
        </div>
        <StreakCard refreshKey={streakKey} />
        <RatingHistory onRatingDeleted={() => setStreakKey((k) => k + 1)} />
      </main>
    </div>
  );
}

export default withAuth(HistoryPage);
