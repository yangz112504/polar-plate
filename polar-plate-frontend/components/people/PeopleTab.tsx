import { Search } from "lucide-react";
import { useState } from "react";
import PersonCard from "@/components/people/PersonCard";
import YourFriends from "@/components/people/YourFriends";
import { MAX_SEARCH_LENGTH, usePeopleSearch } from "@/lib/usePeopleSearch";

/**
 * The People tab of the main page: find anyone by the start of their username (SystemDesign.md #43). At most
 * 5 results, friends first with a "Friend" tag. A result only opens the profile; adding someone happens there.
 * Beside it (below it on phones) are all your friends (#53).
 * Side effects: GET /api/users/search while typing (see `usePeopleSearch`), and the request of `YourFriends`.
 */
function PeopleTab() {
  const [text, setText] = useState("");
  const result = usePeopleSearch(text);
  const people = result && "people" in result ? result.people : [];

  return (
    <div
      className="grid w-full flex-1 content-start gap-8 px-5 pb-8 pt-[18px]
                 lg:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)] lg:gap-x-12 lg:px-12 lg:pt-6"
    >
      <div className="min-w-0">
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
                <PersonCard person={p}>
                  {p.isFriend && (
                    <span className="flex-none rounded-full border border-brick px-2 py-px text-[13px] font-semibold text-brick">Friend</span>
                  )}
                </PersonCard>
              </li>
            ))}
          </ul>
        )}
      </div>
      <YourFriends />
    </div>
  );
}

export default PeopleTab;
