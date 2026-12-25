"use client";

import { useRouter } from "next/navigation";

/**
 * Whether this tab has an earlier page of our site to return to. Asks the browser's Navigation API, because
 * `history.length` also counts the pages AHEAD: on a tab's first page, after going back to it, it is still
 * above 1. Browsers without that API fall back to the length, where that one case stays wrong.
 * @returns True if going back leads somewhere.
 */
function hasPreviousPage(): boolean {
  // Typed by hand and optional, because older browsers don't have it.
  const { navigation } = window as { navigation?: { canGoBack: boolean } };
  // The length includes the current page, so 1 means there is nothing before it.
  return navigation ? navigation.canGoBack : window.history.length > 1;
}

/**
 * "← Back": returns to the page the user came from, like the browser's own back button. When there is none
 * (a link opened in a new tab), it goes to `fallback` instead, so the button always does something.
 * Side effects: navigates.
 * @param fallback Where to go without a previous page; the menu by default.
 * @param arrowOnPhones Shows only the arrow below `sm`, to leave room beside it. Screen readers still hear "Back".
 */
function BackButton({ fallback = "/dashboard", arrowOnPhones = false }: { fallback?: string; arrowOnPhones?: boolean }) {
  const router = useRouter();
  return (
    <button
      type="button"
      onClick={() => (hasPreviousPage() ? router.back() : router.push(fallback))}
      // -ml-2 lines the text up with the page's left edge despite the padding of the 44px press area.
      className="-ml-2 inline-flex min-h-11 min-w-11 cursor-pointer items-center rounded-md px-2 text-[15px] font-medium text-brick underline-offset-2
                 hover:underline focus-visible:outline-2 focus-visible:outline-brick"
    >
      <span aria-hidden="true">&larr;&nbsp;</span>
      <span className={arrowOnPhones ? "sr-only sm:not-sr-only" : undefined}>Back</span>
    </button>
  );
}

export default BackButton;
