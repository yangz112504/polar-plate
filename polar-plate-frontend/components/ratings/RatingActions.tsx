"use client";

import { EllipsisVertical } from "lucide-react";
import { formatDay } from "@/components/ratings/RatedMeal";
import type { HistoryEntry } from "@/lib/parseHistory";
import { useDisclosure } from "@/lib/useDisclosure";

const itemClass =
  "flex min-h-11 w-full cursor-pointer items-center rounded-md px-3 text-left text-[15px] font-medium " +
  "transition-colors hover:bg-panel focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-brick";

interface RatingActionsProps {
  entry: HistoryEntry;
  /** True when the whole menu is shown instead of just the main dishes. */
  expanded: boolean;
  onToggleExpanded: () => void;
  /** Adds "Pin to favorites" / "Remove from favorites". Your own History only. */
  onToggleFavorite?: () => void;
  /** Adds "Add note" / "Edit note". Your own History only. */
  onEditNote?: () => void;
  /** Adds "Delete rating". Your own History only. */
  onAskDelete?: () => void;
  /** True while a request for this rating is in flight. */
  disabled?: boolean;
}

/**
 * The three-dot menu of one rating, shared by the History page and profiles. Only the items it gets a
 * function for are shown, so a profile can't offer pin, note or delete by accident. A disclosure button
 * (`aria-expanded`), like the account menu. It closes after a choice, on Escape (focus goes back to the
 * button), on a press outside and when keyboard focus leaves it, so only one is ever open.
 * Side effects: document listeners while open.
 */
function RatingActions({ entry, expanded, onToggleExpanded, onToggleFavorite, onEditNote, onAskDelete, disabled }: RatingActionsProps) {
  const { open, setOpen, triggerRef, wrapperProps } = useDisclosure();

  /** Closes the menu, then runs the chosen action. */
  const choose = (action: () => void) => () => {
    setOpen(false);
    action();
  };

  return (
    <span
      {...wrapperProps}
      className="relative"
    >
      <button
        ref={triggerRef}
        type="button"
        aria-label={`Actions for ${entry.hall} ${entry.mealType} on ${formatDay(entry.serviceDate)}`}
        aria-expanded={open}
        disabled={disabled}
        onClick={() => setOpen((o) => !o)}
        className="flex min-h-11 min-w-11 cursor-pointer items-center justify-center rounded-full bg-panel text-ink transition-colors
                   hover:bg-line disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brick"
      >
        <EllipsisVertical aria-hidden="true" strokeWidth={3} className="h-6 w-6" />
      </button>
      {open && (
        <div className="absolute right-0 top-full z-20 mt-1 w-56 rounded-lg border border-line bg-cream-light p-1.5 text-ink shadow-lg">
          {onToggleFavorite && (
            <button type="button" onClick={choose(onToggleFavorite)} className={itemClass}>
              {entry.isFavorite ? "Remove from favorites" : "Pin to favorites"}
            </button>
          )}
          <button type="button" onClick={choose(onToggleExpanded)} className={itemClass}>
            {expanded ? "Show main dishes only" : "View full menu"}
          </button>
          {onEditNote && (
            <button type="button" onClick={choose(onEditNote)} className={itemClass}>
              {entry.note ? "Edit note" : "Add note"}
            </button>
          )}
          {onAskDelete && (
            <button type="button" onClick={choose(onAskDelete)} className={`${itemClass} text-brick`}>
              Delete rating
            </button>
          )}
        </div>
      )}
    </span>
  );
}

export default RatingActions;
