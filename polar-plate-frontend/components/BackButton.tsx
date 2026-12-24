"use client";

import { useRouter } from "next/navigation";

/**
 * "← Back": returns to the page the user came from, like the browser's own back button. When there is none
 * (a link opened in a new tab), it goes to `fallback` instead, so the button always does something.
 * Side effects: navigates.
 * @param fallback Where to go without a previous page; the menu by default.
 */
function BackButton({ fallback = "/dashboard" }: { fallback?: string }) {
  const router = useRouter();
  return (
    <button
      type="button"
      // The history includes the current page, so 1 means there is nothing before it.
      onClick={() => (window.history.length > 1 ? router.back() : router.push(fallback))}
      // -ml-2 lines the text up with the page's left edge despite the padding of the 44px press area.
      className="-ml-2 inline-flex min-h-11 cursor-pointer items-center rounded-md px-2 text-[15px] font-medium text-brick underline-offset-2
                 hover:underline focus-visible:outline-2 focus-visible:outline-brick"
    >
      <span aria-hidden="true">&larr;&nbsp;</span>Back
    </button>
  );
}

export default BackButton;
