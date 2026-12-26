import { X } from "lucide-react";
import { useId } from "react";
import { useModalDialog } from "@/lib/useModalDialog";

/** What to tap on each kind of phone, and the browser that can always do it. */
const GUIDES = {
  iphone: {
    browser: "Safari",
    steps: [
      "Tap the Share button (a square with an arrow pointing up). If you don't see it, tap the ••• button first.",
      "Scroll down and tap “Add to Home Screen”.",
      "Tap “Add”.",
    ],
  },
  android: {
    browser: "Chrome",
    steps: ["Open your browser's menu (often ⋮).", "Tap “Add to Home screen” or “Install app”.", "Confirm."],
  },
};

interface InstallStepsDialogProps {
  phone: keyof typeof GUIDES;
  onClose: () => void;
}

/**
 * The pop-up with written steps for adding the app to the home screen, for when the browser has no install prompt
 * we can open (always on iPhones). Mount it to open it, unmount it to close it.
 * @param phone Which phone's steps to show.
 * @param onClose Called when the user closes it; it must unmount this component.
 */
function InstallStepsDialog({ phone, onClose }: InstallStepsDialogProps) {
  const dialogProps = useModalDialog(onClose);
  const titleId = useId();
  const { browser, steps } = GUIDES[phone];
  return (
    <dialog
      {...dialogProps}
      aria-labelledby={titleId}
      // Same look as the share pop-up: centered, and it scrolls itself on very short screens.
      className="m-auto max-h-[85dvh] w-[calc(100%-2rem)] max-w-sm overflow-y-auto rounded-2xl bg-cream-light p-0 text-ink
                 shadow-[0_8px_32px_rgba(35,31,32,0.3)] backdrop:bg-ink/50"
    >
      <div className="flex items-center justify-between border-b border-line py-1 pl-4 pr-2">
        <h2 id={titleId} className="text-xl font-semibold text-brick">
          Add to Home Screen
        </h2>
        <button
          type="button"
          aria-label="Close steps"
          onClick={onClose}
          className="flex h-11 w-11 cursor-pointer items-center justify-center rounded-full text-ink-soft transition-colors
                     hover:bg-panel focus-visible:outline-2 focus-visible:outline-brick"
        >
          <X aria-hidden="true" className="h-5 w-5" />
        </button>
      </div>
      <div className="p-4 text-base">
        <ol className="list-decimal space-y-2.5 pl-6 marker:font-semibold marker:text-brick">
          {steps.map((step) => (
            <li key={step}>{step}</li>
          ))}
        </ol>
        <p className="mt-4 text-[15px] text-ink-soft">
          Came here from another app, like Instagram? Open this site in {browser} first. You may need to log in once
          more in the new app.
        </p>
      </div>
    </dialog>
  );
}

export default InstallStepsDialog;
