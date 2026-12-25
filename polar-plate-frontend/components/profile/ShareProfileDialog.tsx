"use client";

import { X } from "lucide-react";
import { QRCodeSVG } from "qrcode.react";
import { useId, useState } from "react";
import { useModalDialog } from "@/lib/useModalDialog";

/**
 * Sent along with the link by "Share". It invites people to add you instead of promising your ratings, because only
 * friends can see those. The line break keeps it apart from the link in apps that put both in one text.
 */
const INVITATION = "I'm rating Bowdoin dining hall meals on Polar Plate. Add me and see what's worth eating!\n";

interface ShareProfileDialogProps {
  user: { id: string; username: string };
  onClose: () => void;
}

/**
 * The pop-up behind "Share profile" (SystemDesign.md #50): a QR code of the profile's link, the link itself, and
 * buttons to copy it or hand it to the phone's share sheet. Mount it to open it, unmount it to close it.
 * The code is drawn in the browser, so no outside service sees the link.
 * Side effects: none on the server; the buttons write to the clipboard or open the share sheet.
 */
function ShareProfileDialog({ user, onClose }: ShareProfileDialogProps) {
  const [message, setMessage] = useState("");
  const dialogProps = useModalDialog(onClose);
  const titleId = useId();
  // The address the site is open on, so this is the live address once deployed, with no setting to change.
  // Safe to read while rendering: the pop-up only exists after a click, never on the server.
  const link = `${window.location.origin}/people/${user.id}`;
  // Missing in some desktop browsers and on pages without HTTPS.
  const canShare = typeof navigator.share === "function";

  /** Copies the link and says whether it worked. Browsers without HTTPS have no clipboard, which also ends in the catch. */
  async function copy() {
    try {
      await navigator.clipboard.writeText(link);
      setMessage("Link copied");
    } catch {
      setMessage("Couldn't copy. Select the link above instead.");
    }
  }

  /** Opens the phone's share sheet (*Web Share API*) with the invitation and the link. Closing it without sharing also throws, but isn't a problem to report. */
  async function share() {
    setMessage("");
    try {
      await navigator.share({ title: `${user.username} on Polar Plate`, text: INVITATION, url: link });
    } catch (err) {
      if (err instanceof DOMException && err.name === "AbortError") return;
      setMessage("Couldn't open sharing. Copy the link instead.");
    }
  }

  const button = `min-h-11 flex-1 cursor-pointer rounded-md border border-brick px-5 text-[15px] font-medium transition-colors
                  focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brick`;
  return (
    <dialog
      {...dialogProps}
      aria-labelledby={titleId}
      // m-auto centers it. On very short screens (a phone on its side) the pop-up itself scrolls.
      className="m-auto max-h-[85dvh] w-[calc(100%-2rem)] max-w-sm overflow-y-auto rounded-2xl bg-cream-light p-0 text-ink
                 shadow-[0_8px_32px_rgba(35,31,32,0.3)] backdrop:bg-ink/50"
    >
      <div className="flex items-center justify-between border-b border-line py-1 pl-4 pr-2">
        <h2 id={titleId} className="text-xl font-semibold text-brick">
          Share profile
        </h2>
        <button
          type="button"
          aria-label="Close share profile"
          onClick={onClose}
          className="flex h-11 w-11 cursor-pointer items-center justify-center rounded-full text-ink-soft transition-colors
                     hover:bg-panel focus-visible:outline-2 focus-visible:outline-brick"
        >
          <X aria-hidden="true" className="h-5 w-5" />
        </button>
      </div>
      <div className="flex flex-col items-center px-4 pb-2 pt-4 text-center">
        {/* Black on white with an empty edge of 4 squares: scanners need the contrast and the edge. */}
        <QRCodeSVG
          value={link}
          title={`QR code for ${user.username}'s profile`}
          marginSize={4}
          className="h-auto w-full max-w-56 rounded-xl border border-line"
        />
        <p className="mt-3 text-xl font-semibold [overflow-wrap:anywhere]">{user.username}</p>
        {/* select-all: one tap or click selects the whole link, for browsers that can't copy. */}
        <p className="mt-1 select-all text-[15px] text-ink-soft [overflow-wrap:anywhere]">{link}</p>
        <div className="mt-4 flex w-full gap-3">
          <button type="button" onClick={copy} className={`${button} bg-brick text-cream hover:bg-brick-dark`}>
            Copy link
          </button>
          {canShare && (
            <button type="button" onClick={share} className={`${button} text-brick hover:bg-brick/10`}>
              Share
            </button>
          )}
        </div>
        {/* Always on the page, with room for its text: screen readers only announce changes to a live region they know,
            and the pop-up doesn't jump when the message appears. */}
        <p role="status" className="mt-2 min-h-6 text-[15px] text-ink-soft">
          {message}
        </p>
      </div>
    </dialog>
  );
}

export default ShareProfileDialog;
