import { useEffect, useRef, useState, type FocusEvent } from "react";

/**
 * State for a small menu that a button opens (*disclosure*). It closes on Escape (focus goes back to the button),
 * on a press outside, and when keyboard focus leaves it.
 * @returns `open` and `setOpen`; `wrapperProps` for the <span> around the button and the menu; `triggerRef` for the button.
 * Side effects: document listeners while open.
 */
export function useDisclosure() {
  const [open, setOpen] = useState(false);
  const wrapperRef = useRef<HTMLSpanElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      setOpen(false);
      triggerRef.current?.focus();
    };
    const onPointerDown = (e: PointerEvent) => {
      if (!wrapperRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("keydown", onKeyDown);
    document.addEventListener("pointerdown", onPointerDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("pointerdown", onPointerDown);
    };
  }, [open]);

  // A null relatedTarget (a press on plain text inside the menu) is left to the pointer rule above, or that press
  // would close the menu.
  const onBlur = (e: FocusEvent) => {
    if (e.relatedTarget && !wrapperRef.current?.contains(e.relatedTarget as Node)) setOpen(false);
  };

  return { open, setOpen, triggerRef, wrapperProps: { ref: wrapperRef, onBlur } };
}
