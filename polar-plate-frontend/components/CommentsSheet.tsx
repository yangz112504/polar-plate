"use client";

import { MessageCircle, X } from "lucide-react";
import { useEffect, useId, useRef, useState, type MouseEvent, type PointerEvent, type ReactNode } from "react";

interface CommentsSheetProps {
  /** Number of comments, shown on the button. */
  count: number;
  /** The sheet's content (the `Comments` view in its "sheet" variant). */
  children: ReactNode;
}

/**
 * The comments view on every screen size: a comment-bubble button with the count opens a sheet
 * (SystemDesign.md #39). Phones get a bottom sheet, like Instagram; desktop (`lg` and up) gets a
 * full-height panel on the right, since a full-width bottom sheet looks stretched on a wide screen.
 * The sheet is the browser's native `<dialog>` opened with `showModal()`, which gives a focus trap, Escape
 * to close and a backdrop without any library. The dialog is mounted only while open; when the browser
 * closes it itself (Escape), its "close" event brings our state back in sync.
 * @param props.count Comment count for the button.
 * @param props.children What the sheet shows.
 */
function CommentsSheet({ count, children }: CommentsSheetProps) {
  const [open, setOpen] = useState(false);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const pressStartedOnBackdrop = useRef(false);

  // Runs when the dialog mounts: open it as a modal and slide it in from its edge (bottom on phones, right on desktop).
  useEffect(() => {
    const dialog = dialogRef.current;
    if (!open || !dialog) return;
    if (!dialog.open) dialog.showModal();
    // Component-local animation (no global CSS). Skipped with reduced motion or without the Web Animations API.
    const reduce = window.matchMedia?.("(prefers-reduced-motion: reduce)").matches;
    if (!reduce && typeof dialog.animate === "function") {
      // Same breakpoint as Tailwind's `lg` (1024px), so the motion matches the edge the sheet is pinned to.
      const desktop = window.matchMedia?.("(min-width: 1024px)").matches;
      const from = desktop ? "translateX(100%)" : "translateY(100%)";
      dialog.animate([{ transform: from }, { transform: "none" }], { duration: 260, easing: "cubic-bezier(0.2, 0.8, 0.2, 1)" });
    }
  }, [open]);

  /**
   * Remembers whether a press began on the backdrop (the `<dialog>` itself, not something inside the panel).
   * Needed because a drag that starts inside (selecting text in the box) and ends outside the panel also
   * reports its click on the `<dialog>`, which would otherwise close the sheet and lose the draft.
   */
  function onDialogPointerDown(e: PointerEvent<HTMLDialogElement>) {
    pressStartedOnBackdrop.current = e.target === e.currentTarget;
  }

  /** Closes on a click on the backdrop, but only if the press also started there (see above). */
  function onDialogClick(e: MouseEvent<HTMLDialogElement>) {
    if (e.target === e.currentTarget && pressStartedOnBackdrop.current) setOpen(false);
    pressStartedOnBackdrop.current = false;
  }

  return (
    <>
      <button
        type="button"
        aria-label={`Open comments (${count})`}
        aria-haspopup="dialog"
        onClick={() => setOpen(true)}
        className="flex min-h-11 cursor-pointer items-center gap-1 rounded-full border border-ink px-3 text-[15px] font-semibold text-ink
                   transition-colors hover:bg-panel focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brick"
      >
        <MessageCircle aria-hidden="true" className="h-5 w-5" />
        <span className="tabular-nums">{count}</span>
      </button>
      {open && (
        <dialog
          ref={dialogRef}
          aria-labelledby={titleId}
          onClose={() => setOpen(false)}
          onPointerDown={onDialogPointerDown}
          onClick={onDialogClick}
          // Phone: pinned to the bottom edge, full width, 85% of the dynamic viewport (dvh follows the mobile URL bar).
          // Desktop (lg+): pinned to the right edge, full height, 440px wide, rounded on the left (top-left comes from
          // rounded-t-2xl; corners are set one by one so two radius classes never fight over the same corner).
          className="fixed inset-x-0 bottom-0 top-auto m-0 flex h-[85dvh] max-h-[85dvh] w-full max-w-none flex-col overflow-hidden
                     rounded-t-2xl bg-cream-light p-0 text-ink shadow-[0_-8px_24px_rgba(35,31,32,0.25)] backdrop:bg-ink/50
                     lg:inset-y-0 lg:left-auto lg:right-0 lg:h-dvh lg:max-h-dvh lg:w-[440px] lg:rounded-tr-none lg:rounded-bl-2xl
                     lg:shadow-[-8px_0_24px_rgba(35,31,32,0.25)]"
        >
          <div className="flex flex-none items-center justify-between border-b border-line px-4 py-2">
            {/* A small grab handle, as a visual hint that this is a sheet (not interactive). Phones only. */}
            <span aria-hidden="true" className="absolute left-1/2 lg:hidden top-1.5 h-1 w-10 -translate-x-1/2 rounded-full bg-line" />
            <h2 id={titleId} className="pt-1.5 text-xl font-semibold text-brick">
              Comments
            </h2>
            <button
              type="button"
              aria-label="Close comments"
              onClick={() => setOpen(false)}
              className="flex h-11 w-11 cursor-pointer items-center justify-center rounded-full text-ink-soft transition-colors
                         hover:bg-panel focus-visible:outline-2 focus-visible:outline-brick"
            >
              <X aria-hidden="true" className="h-5 w-5" />
            </button>
          </div>
          {children}
        </dialog>
      )}
    </>
  );
}

export default CommentsSheet;
