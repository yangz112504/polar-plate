"use client";

import Link from "next/link";
import { useEffect, useId, useState } from "react";
import FriendButton, { type Relation } from "@/components/FriendButton";
import { authFetch } from "@/lib/authFetch";
import { avatarColors, avatarLetter } from "@/lib/avatar";
import { usePeopleSearch, type Person } from "@/lib/usePeopleSearch";

/** What GET /api/friends returns. */
type Lists = { friends: Person[]; incoming: Person[]; outgoing: Person[] };

/**
 * Finds how the user stands to someone, from the loaded lists.
 * @param lists The user's lists.
 * @param id The other person's id.
 */
function relationTo(lists: Lists, id: string): Relation {
  const has = (people: Person[]) => people.some((p) => p.id === id);
  if (has(lists.friends)) return "friends";
  if (has(lists.incoming)) return "incoming";
  return has(lists.outgoing) ? "outgoing" : "none";
}

/**
 * Moves a person to the list that fits their new relation, keeping the server's order (friends A-Z, newest
 * request first).
 * @returns New lists; the old ones are not changed.
 */
function move(lists: Lists, person: Person, relation: Relation): Lists {
  const without = (people: Person[]) => people.filter((p) => p.id !== person.id);
  const next = { friends: without(lists.friends), incoming: without(lists.incoming), outgoing: without(lists.outgoing) };
  if (relation === "friends") {
    next.friends = [...next.friends, person].sort((a, b) => a.username.toLowerCase().localeCompare(b.username.toLowerCase()));
  } else if (relation !== "none") {
    next[relation] = [person, ...next[relation]];
  }
  return next;
}

interface PeopleProps {
  title: string;
  people: Person[];
  relationOf: (id: string) => Relation;
  onChanged: (person: Person, relation: Relation) => void;
}

/** A titled list of people, each with their letter avatar, name (a link to their profile) and friend button. */
function People({ title, people, relationOf, onChanged }: PeopleProps) {
  const headingId = useId();
  return (
    <section aria-labelledby={headingId}>
      <h2 id={headingId} className="mb-2.5 text-xl font-semibold text-brick">
        {title}
      </h2>
      <ul className="grid gap-2.5">
        {people.map((p) => {
          const colors = avatarColors(p.id);
          return (
            <li
              key={p.id}
              className="flex flex-wrap items-center gap-3 rounded-xl border border-line bg-white px-3 py-2.5 shadow-[0_1px_2px_rgba(35,31,32,0.08)]"
            >
              <span
                aria-hidden="true"
                style={{ backgroundColor: colors.bg, color: colors.fg }}
                className="flex h-9 w-9 flex-none items-center justify-center rounded-full font-heading text-lg font-semibold"
              >
                {avatarLetter(p.username)}
              </span>
              {/* min-w-24: a long name wraps its buttons onto the next line instead of shrinking to nothing. */}
              <span className="min-w-24 flex-1 font-semibold [overflow-wrap:anywhere]">
                <Link
                  href={`/people/${p.id}`}
                  className="underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brick"
                >
                  {p.username}
                </Link>
              </span>
              <FriendButton person={p} relation={relationOf(p.id)} onChanged={(relation) => onChanged(p, relation)} />
            </li>
          );
        })}
      </ul>
    </section>
  );
}

/**
 * The Friends page's content: a username search, requests waiting for an answer, friends, and sent requests.
 * After a change the person moves to the right list straight away, without loading everything again.
 * Side effects: GET /api/friends when it appears; searches while typing.
 * @param onChanged Called after every confirmed change, so the page can refresh the account badge.
 */
function FriendList({ onChanged }: { onChanged?: () => void }) {
  // null until loaded.
  const [lists, setLists] = useState<Lists | null>(null);
  const [failed, setFailed] = useState(false);
  const [text, setText] = useState("");
  const result = usePeopleSearch(text);
  const frontEndUrl = process.env.NEXT_PUBLIC_FRONTEND_URL;

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const res = await authFetch(`${frontEndUrl}/api/friends`);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        if (!cancelled) setLists(data);
      } catch (err) {
        console.error("Error loading friends:", err instanceof Error ? err.message : err);
        if (!cancelled) setFailed(true);
      }
    }
    load();
    return () => {
      cancelled = true;
    };
  }, [frontEndUrl]);

  if (failed) return <p className="text-ink-soft">Couldn&apos;t load your friends. Please refresh the page.</p>;
  if (!lists) return <p className="text-ink-soft">Loading friends...</p>;

  const shared = {
    relationOf: (id: string) => relationTo(lists, id),
    onChanged: (person: Person, relation: Relation) => {
      // From the latest state, because two changes can be running at once.
      setLists((current) => current && move(current, person, relation));
      onChanged?.();
    },
  };

  return (
    <div className="space-y-7">
      <div>
        <label htmlFor="people-search" className="mb-2 block text-sm font-medium">
          Find people by username
        </label>
        <input
          id="people-search"
          type="search"
          autoComplete="off"
          // Phones would otherwise capitalize or "correct" a username.
          autoCapitalize="none"
          spellCheck={false}
          maxLength={20}
          value={text}
          onChange={(e) => setText(e.target.value)}
          className="min-h-11 w-full rounded-lg border border-line bg-white px-4 text-base focus:outline-none focus:ring-2 focus:ring-brick"
        />
        {/* A live region, so screen readers hear the outcome while focus stays in the box. */}
        <p role="status" className="mt-1.5 text-sm text-ink-soft">
          {result && "error" in result ? result.error : result?.people.length === 0 ? "No one found." : "Type at least 2 letters."}
        </p>
      </div>
      {result && "people" in result && result.people.length > 0 && <People title="Search results" people={result.people} {...shared} />}
      {lists.incoming.length > 0 && <People title={`Requests (${lists.incoming.length})`} people={lists.incoming} {...shared} />}
      {lists.friends.length > 0 ? (
        <People title={`Your friends (${lists.friends.length})`} people={lists.friends} {...shared} />
      ) : (
        <div className="rounded-xl border border-line bg-cream-light px-4 py-6 text-center">
          <p className="font-semibold">No friends yet</p>
          <p className="mt-1 text-sm text-ink-soft">Search for someone&apos;s username above to send a request.</p>
        </div>
      )}
      {lists.outgoing.length > 0 && <People title={`Sent (${lists.outgoing.length})`} people={lists.outgoing} {...shared} />}
    </div>
  );
}

export default FriendList;
