import { X } from "lucide-react";

interface DialogHeaderProps {
  title: string;
  /** Id of the heading; the <dialog> names itself with it through `aria-labelledby`. */
  titleId: string;
  /** What screen readers call the X button, e.g. "Close friends". */
  closeLabel: string;
  onClose: () => void;
}

/** The top bar of a pop-up: its title and an X button. */
function DialogHeader({ title, titleId, closeLabel, onClose }: DialogHeaderProps) {
  return (
    <div className="flex flex-none items-center justify-between border-b border-line py-1 pl-4 pr-2">
      <h2 id={titleId} className="text-xl font-semibold text-brick">
        {title}
      </h2>
      <button
        type="button"
        aria-label={closeLabel}
        onClick={onClose}
        className="flex h-11 w-11 cursor-pointer items-center justify-center rounded-full text-ink-soft transition-colors
                   hover:bg-panel focus-visible:outline-2 focus-visible:outline-brick"
      >
        <X aria-hidden="true" className="h-5 w-5" />
      </button>
    </div>
  );
}

export default DialogHeader;
