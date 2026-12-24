"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import FriendButton, { type Relation } from "@/components/FriendButton";
import RatedMeal from "@/components/profile/RatedMeal";
import StreakBanner from "@/components/profile/StreakBanner";
import SegmentedTabs from "@/components/SegmentedTabs";
import { authFetch } from "@/lib/authFetch";
import { avatarColors, avatarLetter } from "@/lib/avatar";
import type { StreakData } from "@/lib/parseStreak";
import type { Person } from "@/lib/usePeopleSearch";
import { useUserHistory } from "@/lib/useUserHistory";

/** What GET /api/users/:userId/profile returns. The streak is null unless you may see everything. */
type ProfileData = {
  user: { id: string; username: string; bio: string | null };
  friendCount: number;
  relation: Relation | "self";
  streak: StreakData | null;
};

const linkClass =
  "font-medium text-brick underline-offset-2 hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brick";

/**
 * A user's letter avatar. Decoration only: the name always stands next to it.
 * @param className Size and text size classes.
 */
function Avatar({ person, className }: { person: Person; className: string }) {
  const { bg, fg } = avatarColors(person.id);
  return (
    <span
      aria-hidden="true"
      style={{ backgroundColor: bg, color: fg }}
      className={`flex flex-none items-center justify-center rounded-full font-heading font-semibold ${className}`}
    >
      {avatarLetter(person.username)}
    </span>
  );
}

/**
 * The Friends tab: the accepted friends of a user, each linking to their profile. Loads when the tab opens.
 * Side effects: GET /api/users/:userId/friends.
 */
function FriendsOf({ userId }: { userId: string }) {
  const [friends, setFriends] = useState<Person[] | null>(null);
  const [failed, setFailed] = useState(false);
  const frontEndUrl = process.env.NEXT_PUBLIC_FRONTEND_URL;

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const res = await authFetch(`${frontEndUrl}/api/users/${userId}/friends`);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const data = await res.json();
        if (!cancelled) setFriends(data.friends);
      } catch (err) {
        console.error("Error loading friends:", err instanceof Error ? err.message : err);
        if (!cancelled) setFailed(true);
      }
    }
    load();
    return () => {
      cancelled = true;
    };
  }, [userId, frontEndUrl]);

  if (failed) return <p className="text-ink-soft">Couldn&apos;t load the friends list.</p>;
  if (!friends) return <p className="text-ink-soft">Loading friends...</p>;
  if (friends.length === 0) return <p className="text-ink-soft">No friends yet.</p>;
  return (
    <ul className="grid gap-2.5 sm:grid-cols-2">
      {friends.map((f) => (
        <li key={f.id}>
          <Link
            href={`/people/${f.id}`}
            className="flex min-h-11 items-center gap-3 rounded-xl border border-line bg-white px-3 py-2.5 font-semibold shadow-[0_1px_2px_rgba(35,31,32,0.08)]
                       transition-colors hover:bg-panel focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brick"
          >
            <Avatar person={f} className="h-9 w-9 text-lg" />
            <span className="min-w-0 [overflow-wrap:anywhere]">{f.username}</span>
          </Link>
        </li>
      ))}
    </ul>
  );
}

/**
 * What only friends (and you) see below the streak: favorites, then History / Friends tabs. The server lists
 * favorites first, so they arrive with the first ratings and need no request of their own. The history is
 * kept here rather than in its tab, so switching tabs doesn't lose what was loaded.
 */
function PrivatePart({ userId }: { userId: string }) {
  const { entries, total, status, hasMore, loadMore } = useUserHistory(userId);
  const [tab, setTab] = useState("History");
  const favorites = entries.filter((e) => e.isFavorite);
  const others = entries.filter((e) => !e.isFavorite);

  return (
    <>
      {favorites.length > 0 && (
        <section aria-labelledby="favorites-heading">
          <h2 id="favorites-heading" className="mb-4 text-2xl font-semibold text-brick">
            Favorites
          </h2>
          <ul className="space-y-4">
            {favorites.map((e) => (
              <RatedMeal key={e.mealId} entry={e} />
            ))}
          </ul>
        </section>
      )}
      <SegmentedTabs label="Profile sections" options={["History", "Friends"]} value={tab} onChange={setTab} />
      <section aria-label={tab}>
        {tab === "Friends" ? (
          <FriendsOf userId={userId} />
        ) : (
          <div className="space-y-4">
            {others.length > 0 && (
              <ul className="space-y-4">
                {others.map((e) => (
                  <RatedMeal key={e.mealId} entry={e} />
                ))}
              </ul>
            )}
            {status === "ready" && others.length === 0 && !hasMore && (
              <p className="text-ink-soft">{total === 0 ? "No ratings yet." : "No other ratings yet."}</p>
            )}
            {status === "loading" && <p className="text-ink-soft">Loading ratings...</p>}
            {status === "failed" && <p className="text-ink-soft">Couldn&apos;t load the ratings.</p>}
            {(status === "failed" || (status === "ready" && hasMore)) && (
              <button
                type="button"
                onClick={loadMore}
                className="min-h-11 cursor-pointer rounded-md border border-brick px-5 font-medium text-brick transition-colors hover:bg-brick/10
                           focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brick"
              >
                {status === "failed" ? "Try again" : "Show more"}
              </button>
            )}
          </div>
        )}
      </section>
    </>
  );
}

interface PublicProfileProps {
  userId: string;
  /** Called after a friend change, so the page can refresh the account badge. */
  onChanged?: () => void;
}

/** The profile of one user; see `PublicProfile`. */
function Profile({ userId, onChanged }: PublicProfileProps) {
  const [data, setData] = useState<ProfileData | null>(null);
  const [problem, setProblem] = useState<"missing" | "failed" | null>(null);
  const [reloadKey, setReloadKey] = useState(0); // bumped after a friend change
  const frontEndUrl = process.env.NEXT_PUBLIC_FRONTEND_URL;

  useEffect(() => {
    let cancelled = false;
    async function load() {
      try {
        const res = await authFetch(`${frontEndUrl}/api/users/${userId}/profile`);
        // 400 = the id in the address isn't even a valid one.
        if (res.status === 404 || res.status === 400) {
          if (!cancelled) setProblem("missing");
          return;
        }
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        const body = await res.json();
        if (!cancelled) setData(body);
      } catch (err) {
        console.error("Error loading profile:", err instanceof Error ? err.message : err);
        if (!cancelled) setProblem("failed");
      }
    }
    load();
    return () => {
      cancelled = true;
    };
  }, [userId, reloadKey, frontEndUrl]);

  if (problem === "missing") return <p className="text-ink-soft">This profile doesn&apos;t exist.</p>;
  // A failed reload keeps what is on screen; it is still correct apart from the friend count.
  if (!data) return <p className="text-ink-soft">{problem ? "Couldn't load this profile. Please refresh the page." : "Loading profile..."}</p>;
  const { user, friendCount, relation, streak } = data;

  /** Applies the new relation at once (so private data disappears without waiting), then reloads the rest. */
  const changeRelation = (next: Relation) => {
    setData({ ...data, relation: next, streak: null });
    setReloadKey((k) => k + 1);
    onChanged?.();
  };

  return (
    <div className="space-y-6">
      <div className="space-y-4">
        <div className="flex flex-wrap items-center gap-4">
          <Avatar person={user} className="h-[76px] w-[76px] border-2 border-ink text-4xl" />
          {/* min-w-44: on a phone the button wraps below instead of squeezing a long name into pieces. */}
          <div className="min-w-44 flex-1">
            <h2 className="text-3xl font-semibold text-ink [overflow-wrap:anywhere]">{user.username}</h2>
            <p className="text-ink-soft">{friendCount === 1 ? "1 friend" : `${friendCount} friends`}</p>
          </div>
          {relation === "self" ? (
            <Link href="/profile/settings" className={linkClass}>
              {user.bio ? "Edit bio" : "Add a bio"}
            </Link>
          ) : (
            <FriendButton person={user} relation={relation} onChanged={changeRelation} />
          )}
        </div>
        {user.bio && (
          <p data-testid="bio" className="whitespace-pre-line [overflow-wrap:anywhere]">
            {user.bio}
          </p>
        )}
      </div>
      {relation === "self" || relation === "friends" ? (
        <>
          {streak && <StreakBanner streak={streak} label="Streak" />}
          <PrivatePart userId={userId} />
        </>
      ) : (
        <div className="rounded-xl border border-line bg-cream-light px-4 py-6 text-center">
          <p className="font-heading text-xl font-semibold">Only friends can see more</p>
          <p className="mt-1 text-ink-soft [overflow-wrap:anywhere]">
            Become friends to see {user.username}&apos;s streak, favorites, history and friends.
          </p>
        </div>
      )}
    </div>
  );
}

/**
 * The profile page's content (Step 11, SystemDesign.md #42): avatar, name, friend count, bio and friend
 * button for everyone; streak, favorites, history and friends for friends and yourself. The server enforces
 * who sees what; this only avoids asking for data it would refuse.
 *
 * The `key` makes React build a fresh component for another person, so nothing of the previous one (loaded
 * ratings, open tab) can stay on screen.
 * Side effects: GET /api/users/:userId/profile, plus history and friends when allowed.
 */
function PublicProfile(props: PublicProfileProps) {
  return <Profile key={props.userId} {...props} />;
}

export default PublicProfile;
