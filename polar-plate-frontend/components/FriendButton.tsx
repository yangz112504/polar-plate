"use client";

import { useState } from "react";
import { toast } from "react-toastify";
import ConfirmPrompt from "@/components/profile/ConfirmPrompt";
import { authFetch } from "@/lib/authFetch";

/** How the logged-in user stands to someone: "outgoing" = I asked them, "incoming" = they asked me. */
export type Relation = "none" | "outgoing" | "incoming" | "friends";

/** Error toasts stay 4 seconds (the app default is shorter), like on the History page. */
const ERROR_TOAST = { autoClose: 4000 };

const buttonClass =
  "min-h-11 cursor-pointer rounded-md border border-brick px-4 text-[15px] font-medium transition-colors " +
  "disabled:cursor-not-allowed disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brick";
const filled = `${buttonClass} bg-brick text-cream hover:bg-brick-dark`;
const outlined = `${buttonClass} text-brick hover:bg-brick/10`;

interface FriendButtonProps {
  person: { id: string; username: string };
  relation: Relation;
  /** Called with the relation the server reports: after a change, or when it refused because things had changed. */
  onChanged: (relation: Relation) => void;
  /** Shows errors as text under the Unfriend button instead of a toast. Needed inside a pop-up, which covers toasts. */
  inlineErrors?: boolean;
}

/**
 * The friend action(s) for one person: Add, Cancel request, Accept / Decline, or Unfriend (which asks first).
 * The parent owns the relation; this only sends the change and reports what the server answered, because
 * adding someone who already asked you makes you friends at once. Buttons are disabled while a request runs.
 * A DELETE also says what the button was about, so an outdated page can't end a friendship with "Cancel request".
 * Side effects: PUT or DELETE /api/friends/...; shows the server's message on failure.
 */
function FriendButton({ person, relation, onChanged, inlineErrors = false }: FriendButtonProps) {
  const [busy, setBusy] = useState(false);
  const [confirming, setConfirming] = useState(false);
  const [error, setError] = useState<string | null>(null); // only used with inlineErrors
  const frontEndUrl = process.env.NEXT_PUBLIC_FRONTEND_URL;

  /**
   * Shows a failure where the user can see it: under the button, or as a toast.
   * @param message Text to show.
   */
  function showError(message: string) {
    if (inlineErrors) setError(message);
    else toast.error(message, ERROR_TOAST);
  }

  /**
   * Sends one change for this person and reports the new relation.
   * @param method PUT to add or accept, DELETE to cancel, decline or unfriend.
   * @param suffix "/accept" when accepting, otherwise empty.
   * Side effects: on 409 (the relation had already changed) shows the message and reports the current relation.
   */
  async function send(method: "PUT" | "DELETE", suffix = "") {
    setBusy(true);
    setError(null);
    const query = method === "DELETE" ? `?expect=${relation}` : "";
    try {
      const res = await authFetch(`${frontEndUrl}/api/friends/${person.id}${suffix}${query}`, { method });
      const body = await res.json().catch(() => ({}));
      if (!res.ok) showError(body.message || "Something went wrong. Please try again.");
      if (res.ok || (res.status === 409 && body.relation)) onChanged(body.relation);
    } catch (err) {
      console.error("Friend request failed:", err instanceof Error ? err.message : err);
      showError("Couldn't reach the server. Please try again.");
    } finally {
      setBusy(false);
      setConfirming(false);
    }
  }

  // The labels name the person, because a list has many of these buttons and "Accept" alone says too little.
  const name = person.username;
  if (relation === "none") {
    return (
      <button type="button" className={filled} disabled={busy} aria-label={`Add ${name} as a friend`} onClick={() => send("PUT")}>
        Add friend
      </button>
    );
  }
  if (relation === "outgoing") {
    return (
      <button type="button" className={outlined} disabled={busy} aria-label={`Cancel request to ${name}`} onClick={() => send("DELETE")}>
        Cancel request
      </button>
    );
  }
  if (relation === "incoming") {
    return (
      <span className="flex gap-2">
        <button type="button" className={filled} disabled={busy} aria-label={`Accept ${name}`} onClick={() => send("PUT", "/accept")}>
          Accept
        </button>
        <button type="button" className={outlined} disabled={busy} aria-label={`Decline ${name}`} onClick={() => send("DELETE")}>
          Decline
        </button>
      </span>
    );
  }
  if (confirming) {
    return (
      <div className="w-full">
        <ConfirmPrompt label="Confirm unfriend" busy={busy} onConfirm={() => send("DELETE")} onCancel={() => setConfirming(false)}>
          Remove {name} from your friends?
        </ConfirmPrompt>
      </div>
    );
  }
  return (
    <>
      <button type="button" className={outlined} aria-label={`Unfriend ${name}`} onClick={() => setConfirming(true)}>
        Unfriend
      </button>
      {error && (
        <p role="alert" className="w-full text-sm text-red-700">
          {error}
        </p>
      )}
    </>
  );
}

export default FriendButton;
