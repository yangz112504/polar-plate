'use client';

import withAuth from "@/components/shared/withAuth";
import DiningHallMenu from "@/components/menu/DiningHallMenu";
import UserBadge from "@/components/shared/UserBadge";
import { useLogout } from "@/lib/useLogout";

/** The signed-in home: the menu view, with the account menu in the brick header. */
function DashboardPage() {
  const logout = useLogout();

  return (
    <main className="min-h-dvh bg-cream">
      <DiningHallMenu headerRight={<UserBadge onLogout={logout} />} />
    </main>
  );
}

export default withAuth(DashboardPage);
