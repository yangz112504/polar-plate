"use client";

import { useState } from "react";
import FriendList from "@/components/profile/FriendList";
import ProfileShell from "@/components/profile/ProfileShell";
import withAuth from "@/components/withAuth";

/** The Friends page: find people, answer requests, and manage friends. A change refreshes the account badge. */
function FriendsPage() {
  const [changes, setChanges] = useState(0);
  return (
    <ProfileShell title="Friends" back={{ href: "/dashboard", label: "Back to the menu" }} refreshKey={changes}>
      <FriendList onChanged={() => setChanges((n) => n + 1)} />
    </ProfileShell>
  );
}

export default withAuth(FriendsPage);
