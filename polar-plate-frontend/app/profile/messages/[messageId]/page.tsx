"use client";

import { useParams } from "next/navigation";
import { useState } from "react";
import MessageThread from "@/components/profile/MessageThread";
import ProfileShell from "@/components/profile/ProfileShell";
import withAuth from "@/components/withAuth";

/** One message's conversation. Opening it marks the message as read, which also updates the header's badge. */
function MessagePage() {
  const { messageId } = useParams<{ messageId: string }>();
  const [readKey, setReadKey] = useState(0);
  return (
    <ProfileShell title="Conversation" back={{ href: "/profile/messages", label: "Back to messages" }} refreshKey={readKey}>
      <MessageThread messageId={messageId} onRead={() => setReadKey((k) => k + 1)} />
    </ProfileShell>
  );
}

export default withAuth(MessagePage);
