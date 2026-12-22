"use client";

import MessageList from "@/components/profile/MessageList";
import ProfileShell from "@/components/profile/ProfileShell";
import withAuth from "@/components/withAuth";

/** The inbox page: replies to you and tags of you from the last 7 days. */
function MessagesPage() {
  return (
    <ProfileShell title="Messages" back={{ href: "/dashboard", label: "Back to the menu" }}>
      <MessageList />
    </ProfileShell>
  );
}

export default withAuth(MessagesPage);
