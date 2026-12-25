import Link from "next/link";
import type { ReactNode } from "react";
import Avatar from "@/components/profile/Avatar";
import type { Person } from "@/lib/usePeopleSearch";

/**
 * One person as a white card that leads to their profile. Used on the People tab, for the search results and for
 * your friends, so both lists look the same.
 * @param props.person Who to show.
 * @param props.children Optional extra at the right end, e.g. the "Friend" tag.
 */
function PersonCard({ person, children }: { person: Person; children?: ReactNode }) {
  return (
    <Link
      href={`/people/${person.id}`}
      className="flex min-h-11 items-center gap-3 rounded-xl border border-line bg-white px-3 py-2.5 shadow-[0_1px_2px_rgba(35,31,32,0.08)]
                 transition-colors hover:bg-panel focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brick"
    >
      <Avatar person={person} className="h-9 w-9 text-lg" />
      <span className="min-w-0 flex-1 font-semibold [overflow-wrap:anywhere]">{person.username}</span>
      {children}
    </Link>
  );
}

export default PersonCard;
