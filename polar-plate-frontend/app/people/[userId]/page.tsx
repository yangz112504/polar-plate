"use client";

import { useParams } from "next/navigation";
import { useState } from "react";
import ProfileShell from "@/components/profile/ProfileShell";
import PublicProfile from "@/components/profile/PublicProfile";
import withAuth from "@/components/shared/withAuth";

/** Anyone's profile page, including your own. The address holds the user id, so it survives a rename. No title: the username is the heading. */
function PersonPage() {
  const { userId } = useParams<{ userId: string }>();
  const [changes, setChanges] = useState(0);
  return (
    <ProfileShell backBesideContent refreshKey={changes}>
      <PublicProfile userId={userId} onChanged={() => setChanges((n) => n + 1)} />
    </ProfileShell>
  );
}

export default withAuth(PersonPage);
