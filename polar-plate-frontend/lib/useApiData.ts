import { useEffect, useState, type Dispatch, type SetStateAction } from "react";
import { authFetch } from "@/lib/authFetch";

interface ApiDataOptions<T> {
  /** Checks and converts the answer; null means it has the wrong shape. Must be stable (defined outside the component). */
  parse?: (body: unknown) => T | null;
  /** Change it to load again. */
  refreshKey?: number;
}

/**
 * Loads something from the backend when the component appears, and again when the path or `refreshKey` changes.
 * An answer that arrives after that, or after the component is gone, is dropped, so an old answer can't replace a
 * newer one (*race condition*). For lists with pages or special answers, write the request out instead.
 * @param path API path, e.g. "/api/friends".
 * @returns `data` (null until loaded and after a failure), `failed`, and `setData` for changes made on the page.
 * Side effects: GET `path` with the saved login; failures go to the console.
 */
export function useApiData<T>(
  path: string,
  { parse, refreshKey = 0 }: ApiDataOptions<T> = {},
): { data: T | null; failed: boolean; setData: Dispatch<SetStateAction<T | null>> } {
  const [data, setData] = useState<T | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const res = await authFetch(path);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const body: unknown = await res.json();
        const next = parse ? parse(body) : (body as T);
        if (next === null) throw new Error("unexpected answer");
        if (cancelled) return;
        setData(next);
        setFailed(false);
      } catch (err) {
        console.error(`Error loading ${path}:`, err instanceof Error ? err.message : err);
        if (cancelled) return;
        setData(null);
        setFailed(true);
      }
    }
    load();
    return () => {
      cancelled = true;
    };
  }, [path, parse, refreshKey]);

  return { data, failed, setData };
}
