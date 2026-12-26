"use client";

import { useEffect, useState } from "react";
import FriendRequests from "@/components/people/FriendRequests";
import MessageList from "@/components/messages/MessageList";
import ProfileShell from "@/components/profile/ProfileShell";
import withAuth from "@/components/shared/withAuth";
import { authFetch } from "@/lib/authFetch";

/**
 * The Notifications page: friend requests waiting for an answer, then the replies to you, tags of you
 * and comments on your ratings. The two load separately, so one failing leaves the other usable.
 *
 * Opening the page clears the number on the account button (SystemDesign.md #45), but only once BOTH lists are on
 * screen: a list that failed to load was not seen. Answering a request refreshes the number too.
 * Side effects: PUT /api/notifications/seen after both lists loaded.
 */
function NotificationsPage() {
  const [refreshKey, setRefreshKey] = useState(0); // bumped to load the number again
  // The server's time when it read each list; null until that list has loaded.
  const [requestsAsOf, setRequestsAsOf] = useState<string | null>(null);
  const [messagesAsOf, setMessagesAsOf] = useState<string | null>(null);
  const frontEndUrl = process.env.NEXT_PUBLIC_FRONTEND_URL;

  useEffect(() => {
    if (!requestsAsOf || !messagesAsOf) return;
    // The earlier time, so something that arrived between the two reads still counts as new. Both times have the
    // same format, so comparing the texts compares the times (a Date would lose the microseconds).
    const upTo = requestsAsOf < messagesAsOf ? requestsAsOf : messagesAsOf;
    async function reportSeen() {
      try {
        const res = await authFetch(`${frontEndUrl}/api/notifications/seen`, {
          method: "PUT",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ upTo }),
        });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        setRefreshKey((n) => n + 1);
      } catch (err) {
        // No message for the user: the number just stays until the next visit.
        console.error("Error clearing the notifications number:", err instanceof Error ? err.message : err);
      }
    }
    reportSeen();
  }, [requestsAsOf, messagesAsOf, frontEndUrl]);

  return (
    <ProfileShell title="Notifications" refreshKey={refreshKey}>
      <FriendRequests onAnswered={() => setRefreshKey((n) => n + 1)} onLoaded={setRequestsAsOf} />
      <MessageList onLoaded={setMessagesAsOf} />
    </ProfileShell>
  );
}

export default withAuth(NotificationsPage);
