import PersonCard from "@/components/people/PersonCard";
import { useApiData } from "@/lib/useApiData";
import type { Person } from "@/lib/usePeopleSearch";

/**
 * The "Your friends" part of the People tab: every friend, A-Z, each leading to their profile (SystemDesign.md
 * #53). Names only; unfriending happens on the profile. The answer also holds open requests, which are left out
 * because they are answered on the Notifications page.
 * Side effects: GET /api/friends when it appears, so the list is fresh each time the tab opens.
 */
function YourFriends() {
  const { data, failed } = useApiData<{ friends: Person[] }>("/api/friends");
  const friends = data?.friends;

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
