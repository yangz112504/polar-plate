import { Search } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import Avatar from "@/components/profile/Avatar";
import { MAX_SEARCH_LENGTH, usePeopleSearch } from "@/lib/usePeopleSearch";

/**
 * The People tab of the main page: find anyone by the start of their username (SystemDesign.md #43). At most
 * 5 results, friends first with a "Friend" tag. A result only opens the profile; adding someone happens there.
 * Side effects: GET /api/users/search while typing (see `usePeopleSearch`).
 */
function PeopleTab() {
  const [text, setText] = useState("");
  const result = usePeopleSearch(text);
  const people = result && "people" in result ? result.people : [];

  return (
    <div className="w-full max-w-2xl flex-1 px-5 pb-8 pt-[18px] lg:px-12 lg:pt-6">
      <h1 className="text-[40px] font-extrabold leading-[1.02] lg:text-4xl lg:leading-none">Find people</h1>
      <div className="relative mt-4">
        <Search aria-hidden="true" className="pointer-events-none absolute left-3 top-3 h-5 w-5 text-ink-soft" />
        <input
          type="search"
          aria-label="Search username"
          placeholder="Search username"
          autoComplete="off"
          // Phones would otherwise capitalize or "correct" a username.
          autoCapitalize="none"
          spellCheck={false}
          maxLength={MAX_SEARCH_LENGTH}
          value={text}
          onChange={(e) => setText(e.target.value)}
          className="h-11 w-full rounded-lg border border-line bg-white pl-10 pr-3 text-base focus:outline-none focus:ring-2 focus:ring-brick"
        />
      </div>
      {/* A live region, so screen readers hear the outcome while focus stays in the box. */}
      <p role="status" className="mt-1.5 min-h-5 text-sm text-ink-soft">
        {!result && "Type at least 2 letters."}
        {result && "error" in result && result.error}
        {result && "people" in result && people.length === 0 && "No one found."}
      </p>
      {people.length > 0 && (
        <ul aria-label="Search results" className="mt-3 grid gap-2.5">
          {people.map((p) => (
            <li key={p.id}>
              <Link
                href={`/people/${p.id}`}
                className="flex min-h-11 items-center gap-3 rounded-xl border border-line bg-white px-3 py-2.5 shadow-[0_1px_2px_rgba(35,31,32,0.08)]
                           transition-colors hover:bg-panel focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brick"
              >
                <Avatar person={p} className="h-9 w-9 text-lg" />
                <span className="min-w-0 flex-1 font-semibold [overflow-wrap:anywhere]">{p.username}</span>
                {p.isFriend && (
                  <span className="flex-none rounded-full border border-brick px-2 py-px text-[13px] font-semibold text-brick">Friend</span>
                )}
              </Link>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

export default PeopleTab;
