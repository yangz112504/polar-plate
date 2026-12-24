"use client";

import { useState } from "react";
import FriendRequests from "@/components/profile/FriendRequests";
import MessageList from "@/components/profile/MessageList";
import ProfileShell from "@/components/profile/ProfileShell";
import withAuth from "@/components/withAuth";

/**
 * The Notifications page: friend requests waiting for an answer, then the replies to you and tags of you
 * from the last 7 days. The two load separately, so one failing leaves the other usable. Answering a request
 * also refreshes the number on the account button.
 */
function NotificationsPage() {
  const [answered, setAnswered] = useState(0);
  return (
    <ProfileShell title="Notifications" refreshKey={answered}>
      <FriendRequests onAnswered={() => setAnswered((n) => n + 1)} />
      <MessageList />
    </ProfileShell>
  );
}

export default withAuth(NotificationsPage);
