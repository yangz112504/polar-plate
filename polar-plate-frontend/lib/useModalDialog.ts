import { useEffect, useRef, type MouseEvent, type PointerEvent } from "react";

/**
 * Tells whether a press or click landed on the backdrop. The browser reports the backdrop as the `<dialog>` itself, but
 * also the empty areas inside the pop-up (e.g. below a short list), so the position has to be outside its box too.
 * @param e A pointer or mouse event handled on the `<dialog>`.
 * @returns True only for the backdrop.
 */
function isOnBackdrop(e: MouseEvent<HTMLDialogElement>): boolean {
  if (e.target !== e.currentTarget) return false;
  const box = e.currentTarget.getBoundingClientRect();
  const inside = e.clientX > box.left && e.clientX < box.right && e.clientY > box.top && e.clientY < box.bottom;
  return !inside;
}

/**
 * What every pop-up of the app shares: it opens the browser's own `<dialog>` with `showModal()`, which gives a
 * focus trap, Escape to close and a backdrop without a library, and it closes on a click on that backdrop.
 * Mount the `<dialog>` to open it and unmount it to close it.
 *
 * A click only counts when the press also started on the backdrop: a drag that starts inside (selecting text in
 * a box) and ends outside reports its click on the `<dialog>` too, and closing then would lose what was typed.
 * @param onClose Called on a backdrop click and when the browser closes the pop-up itself (Escape). It must unmount the `<dialog>`.
 * @param open Whether the `<dialog>` is mounted. Leave it out in a component that only exists while the pop-up is open.
 * @returns Props to spread on the `<dialog>`; its `ref` can also be used to animate it.
 * Side effects: opens the dialog after it mounts.
 */
export function useModalDialog(onClose: () => void, open = true) {
  const ref = useRef<HTMLDialogElement>(null);
  const pressStartedOnBackdrop = useRef(false);

  useEffect(() => {
    const dialog = ref.current;
    if (open && dialog && !dialog.open) dialog.showModal();
  }, [open]);

  return {
    ref,
    onClose,
    onPointerDown: (e: PointerEvent<HTMLDialogElement>) => {
      pressStartedOnBackdrop.current = isOnBackdrop(e);
    },
    onClick: (e: MouseEvent<HTMLDialogElement>) => {
      if (isOnBackdrop(e) && pressStartedOnBackdrop.current) onClose();
      pressStartedOnBackdrop.current = false;
    },
  };
}
