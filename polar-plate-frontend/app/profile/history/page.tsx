'use client';

import { useState } from "react";
import ProfileShell from "@/components/profile/ProfileShell";
import RatingHistory from "@/components/ratings/RatingHistory";
import StreakCard from "@/components/streaks/StreakCard";
import withAuth from "@/components/shared/withAuth";

/** Rating history: the streak, then every meal the user rated, with a 3-dot menu per row (see `RatingHistory`). */
function HistoryPage() {
  // Bumped when a rating is deleted, so the streak card re-fetches (a delete can break the streak).
  const [streakKey, setStreakKey] = useState(0);
  return (
    <ProfileShell title="History">
      <StreakCard refreshKey={streakKey} />
      <RatingHistory onRatingDeleted={() => setStreakKey((k) => k + 1)} />
    </ProfileShell>
  );
}

export default withAuth(HistoryPage);
