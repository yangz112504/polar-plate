import { useCallback, useState } from "react";

/**
 * Remembers which comments have their replies shown.
 * @returns `expanded` (their ids), `toggle` to show or hide one comment's replies, and `expand` to show them.
 */
export function useExpandedIds() {
  const [expanded, setExpanded] = useState<ReadonlySet<string>>(new Set());
  // Stable, so effects can depend on it.
  const expand = useCallback((id: string) => setExpanded((ids) => new Set(ids).add(id)), []);
  const toggle = (id: string) =>
    setExpanded((ids) => {
      const next = new Set(ids);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  return { expanded, toggle, expand };
}
