'use client';

import { useRouter } from "next/navigation";
import withAuth from "@/components/shared/withAuth";
import DiningHallMenu from "@/components/menu/DiningHallMenu";
import UserBadge from "@/components/shared/UserBadge";

/** The signed-in home: the menu view, with the account menu in the brick header. */
function DashboardPage() {
  const router = useRouter();

  const handleLogout = () => {
    localStorage.removeItem("authToken");
    router.replace("/login");
  };

  return (
    <main className="min-h-dvh bg-cream">
      <DiningHallMenu headerRight={<UserBadge onLogout={handleLogout} />} />
    </main>
  );
}

export default withAuth(DashboardPage);
