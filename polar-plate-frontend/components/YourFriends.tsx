import { useEffect, useState } from "react";
import PersonCard from "@/components/profile/PersonCard";
import { authFetch } from "@/lib/authFetch";
import type { Person } from "@/lib/usePeopleSearch";

/**
 * The "Your friends" part of the People tab: every friend, A-Z, each leading to their profile (SystemDesign.md
 * #53). Names only; unfriending happens on the profile. The answer also holds open requests, which are left out
 * because they are answered on the Notifications page.
 * Side effects: GET /api/friends when it appears, so the list is fresh each time the tab opens.
 */
function YourFriends() {
  const [friends, setFriends] = useState<Person[] | null>(null); // null until loaded
  const [failed, setFailed] = useState(false);
  const frontEndUrl = process.env.NEXT_PUBLIC_FRONTEND_URL;

  useEffect(() => {
    // Set when the tab is left, so a late answer is dropped.
    let cancelled = false;
    async function load() {
      try {
        const res = await authFetch(`${frontEndUrl}/api/friends`);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        if (!cancelled) setFriends(data.friends);
      } catch (err) {
        console.error("Error loading your friends:", err instanceof Error ? err.message : err);
        if (!cancelled) setFailed(true);
      }
    }
    load();
    return () => {
      cancelled = true;
    };
  }, [frontEndUrl]);

  return (
    <section aria-labelledby="your-friends-heading" className="min-w-0">
      <h2 id="your-friends-heading" className="text-2xl font-semibold text-brick">
        Your friends{friends && friends.length > 0 && ` (${friends.length})`}
      </h2>
      {friends && friends.length > 0 ? (
        <ul className="mt-3 grid gap-2.5">
          {friends.map((f) => (
            <li key={f.id}>
              <PersonCard person={f} />
            </li>
          ))}
        </ul>
      ) : (
        <p className="mt-3 text-ink-soft">
          {failed ? "Couldn't load your friends list." : friends ? "No friends yet" : "Loading friends..."}
        </p>
      )}
    </section>
  );
}

export default YourFriends;
