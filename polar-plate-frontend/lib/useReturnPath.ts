import { useEffect, useState } from "react";
import { safeReturnPath } from "@/lib/returnPath";

/**
 * Reads the page to return to after logging in from the address (`?next=...`), for the login and register pages.
 * It is read after the first render: the server renders these pages without knowing the address, and a
 * different first render in the browser would be a *hydration mismatch*.
 * @returns A checked path on this site, or null when there is none (always null on the first render).
 */
export function useReturnPath(): string | null {
  const [returnPath, setReturnPath] = useState<string | null>(null);
  useEffect(() => {
    setReturnPath(safeReturnPath(new URLSearchParams(window.location.search).get("next")));
  }, []);
  return returnPath;
}
