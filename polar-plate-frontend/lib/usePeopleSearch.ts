import { useEffect, useState } from "react";
import { authFetch } from "@/lib/authFetch";

export type Person = { id: string; username: string };
/** A search result; `isFriend` means accepted, not a request that is still open. */
export type FoundPerson = Person & { isFriend: boolean };
/** What a search shows: nothing (null), the people found (maybe none), or an error message. */
export type SearchResult = { people: FoundPerson[] } | { error: string } | null;

/** How long typing must pause before a search is sent. */
const DEBOUNCE_MS = 200;
/** What the server accepts, in characters. Any character goes: older usernames can hold more than today's rule allows. */
const MIN_LENGTH = 2;
export const MAX_SEARCH_LENGTH = 30;

/**
 * Searches users whose name starts with the typed text. Searches are *debounced* (sent after a short pause,
 * not per letter), and an answer for text that has changed since is ignored.
 * @param text The raw text of the search box. Too short text searches nothing and gives null.
 * @returns The latest result; the previous one stays until the next arrives, so the list doesn't flicker.
 * Side effects: GET /api/users/search.
 */
export function usePeopleSearch(text: string): SearchResult {
  const [result, setResult] = useState<SearchResult>(null);
  const frontEndUrl = process.env.NEXT_PUBLIC_FRONTEND_URL;
  const query = text.trim();

  useEffect(() => {
    if (query.length < MIN_LENGTH || query.length > MAX_SEARCH_LENGTH) {
      setResult(null);
      return;
    }
    // Set when the text changes or the component goes away, so a late answer is dropped.
    let cancelled = false;
    const timer = setTimeout(async () => {
      let next: SearchResult;
      try {
        const res = await authFetch(`${frontEndUrl}/api/users/search?scope=people&q=${encodeURIComponent(query)}`);
        const body = await res.json();
        next = res.ok ? { people: body.users } : { error: body.message || "The search failed. Please try again." };
      } catch (err) {
        console.error("Error searching users:", err instanceof Error ? err.message : err);
        next = { error: "Couldn't reach the server. Please try again." };
      }
      if (!cancelled) setResult(next);
    }, DEBOUNCE_MS);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [query, frontEndUrl]);

  return result;
}
