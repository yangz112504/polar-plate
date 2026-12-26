"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type ReactNode } from "react";
import FriendButton, { type Relation } from "@/components/people/FriendButton";
import Avatar from "@/components/shared/Avatar";
import FriendsDialog from "@/components/people/FriendsDialog";
import RatedMeal, { formatDay } from "@/components/ratings/RatedMeal";
import RatingActions from "@/components/ratings/RatingActions";
import RatingComments from "@/components/comments/RatingComments";
import RatingGroup from "@/components/ratings/RatingGroup";
import ShareProfileDialog from "@/components/profile/ShareProfileDialog";
import { authFetch } from "@/lib/authFetch";
import { groupByDay } from "@/lib/groupByDay";
import type { HistoryEntry } from "@/lib/parseHistory";
import type { StreakData } from "@/lib/parseStreak";
import { useUserHistory, type UserHistory } from "@/lib/useUserHistory";

/** What GET /api/users/:userId/profile returns. The streak is null unless you may see everything. */
type ProfileData = {
  user: { id: string; username: string; bio: string | null };
  friendCount: number;
  ratingCount: number;
  relation: Relation | "self";
  streak: StreakData | null;
};

/**
 * One rating on a profile. Its three dots only show or hide the full menu; pin and delete are on your History page.
 * Friends can comment on it.
 * @param inDay True under a day heading, which already says the date.
 * @param ownerName Whose profile it is; missing on your own.
 */
function ProfileMeal({ entry, inDay = false, ownerName }: { entry: HistoryEntry; inDay?: boolean; ownerName?: string }) {
  const [commentCount, setCommentCount] = useState(entry.commentCount);
  const [expanded, setExpanded] = useState(false);
  return (
    <RatedMeal
      entry={entry}
      showDate={!inDay}
      headingLevel={inDay ? 4 : 3}
      expanded={expanded}
      actions={<RatingActions entry={entry} expanded={expanded} onToggleExpanded={() => setExpanded((e) => !e)} />}
    >
      <RatingComments entry={entry} count={commentCount} onCount={setCommentCount} ownerName={ownerName} />
    </RatedMeal>
  );
}

/**
 * What only friends (and you) see below the header: favorites, then the history. The server lists favorites
 * first, so they arrive with the first ratings and need no request of their own.
 * @param history The ratings, loaded by `Profile` at the same time as the header.
 * @param ownerName Whose profile it is; missing on your own.
 */
function PrivatePart({ history, ownerName }: { history: UserHistory; ownerName?: string }) {
  const { entries, total, status, hasMore, loadMore } = history;
  const favorites = entries.filter((e) => e.isFavorite);
  const others = entries.filter((e) => !e.isFavorite);

  return (
    <>
      {favorites.length > 0 && (
        <RatingGroup title="Favorites" level={2}>
          {favorites.map((e) => (
            <ProfileMeal key={e.mealId} entry={e} ownerName={ownerName} />
          ))}
        </RatingGroup>
      )}
      <section aria-labelledby="history-heading">
        <h2 id="history-heading" className="mb-4 text-2xl font-semibold text-brick">
          History
        </h2>
        <div className="space-y-6">
          {/* Always newest first here, so the days can be headings. */}
          {groupByDay(others).map(({ day, entries: meals }) => (
            <RatingGroup key={day} title={formatDay(day, "long")} level={3}>
              {meals.map((e) => (
                <ProfileMeal key={e.mealId} entry={e} inDay ownerName={ownerName} />
              ))}
            </RatingGroup>
          ))}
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
      </section>
    </>
  );
}

/**
 * One number of the profile header, e.g. "68 ratings". On phones the number sits above its label, so three
 * fit next to the photo; from `sm` up they share one line.
 * @param value The number.
 * @param label What is counted, already in singular or plural.
 * @param icon An emoji before the number. Decoration only, hidden from screen readers.
 * @param onOpen Makes the number a button that opens a pop-up. Without it, it is plain text.
 */
function Count({ value, label, icon, onOpen }: { value: number; label: string; icon?: string; onOpen?: () => void }) {
  const layout = "flex flex-col items-center leading-tight sm:flex-row sm:gap-1.5";
  const content = (
    <>
      <span className="whitespace-nowrap text-lg font-semibold tabular-nums">
        {icon && <span aria-hidden="true">{icon} </span>}
        {value}
      </span>{" "}
      <span className="whitespace-nowrap text-[15px] text-ink-soft sm:text-base">{label}</span>
    </>
  );
  if (!onOpen) return <li className={layout}>{content}</li>;
  return (
    <li>
      {/* The invisible ::after makes the touch area larger without moving the numbers around it. */}
      <button
        type="button"
        aria-haspopup="dialog"
        onClick={onOpen}
        className={`${layout} relative cursor-pointer rounded-sm underline-offset-4 after:absolute after:-inset-x-2 after:-inset-y-2.5 hover:underline
                    focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-brick`}
      >
        {content}
      </button>
    </li>
  );
}

interface ProfileHeaderProps {
  data: ProfileData;
  /** Called with the new relation after the friend button changed it. */
  onRelationChanged: (relation: Relation) => void;
  /** Opens the friends pop-up. Missing for strangers, who may see the count but not the list. */
  onOpenFriends?: () => void;
  /** Opens the share pop-up. Its button only shows on your own profile. */
  onShare: () => void;
}

/**
 * The top of a profile, laid out like Instagram's (SystemDesign.md #43). Phones: the name centered on the line
 * of the Back button (which `ProfileShell` pins to the left), then the photo beside the numbers, then bio and button. From `sm` up: the photo on the left and everything else
 * in a column on its right, centered as a block. One set of elements serves both, moved by the grid, so the
 * name is only announced once. The streak is missing when the server didn't send it (not a friend).
 */
function ProfileHeader({ data, onRelationChanged, onOpenFriends, onShare }: ProfileHeaderProps) {
  const { user, friendCount, ratingCount, relation, streak } = data;
  const button = `inline-flex min-h-11 cursor-pointer items-center rounded-md border border-brick px-5 text-[15px] font-medium text-brick transition-colors
                  hover:bg-brick/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brick`;
  return (
    // Spacing is margins, not a row gap: a gap would also appear around the empty row of a missing bio.
    <header className="grid grid-cols-[auto_minmax(0,1fr)] items-center gap-x-5 sm:mx-auto sm:w-fit sm:gap-x-12">
      {/* Phones: 44px free on BOTH sides, so the name clears Back and is still centered on the screen. */}
      <h1
        className="col-span-2 px-11 py-1.5 text-center text-balance text-[22px]/8 font-semibold text-ink [overflow-wrap:anywhere]
                   sm:col-span-1 sm:col-start-2 sm:p-0 sm:text-left sm:text-wrap sm:text-3xl"
      >
        {user.username}
      </h1>
      {/* An explicit row range: `row-span-*` is a shorthand that would override the start row (see #34). */}
      <Avatar
        person={user}
        className="mt-4 h-20 w-20 border-2 border-ink text-4xl sm:col-start-1 sm:row-[1/5] sm:mt-0 sm:h-36 sm:w-36 sm:self-start sm:text-7xl"
      />
      <ul aria-label="Profile numbers" className="mt-4 flex justify-around gap-2 sm:col-start-2 sm:mt-3 sm:justify-start sm:gap-7">
        <Count value={ratingCount} label={ratingCount === 1 ? "rating" : "ratings"} />
        <Count value={friendCount} label={friendCount === 1 ? "friend" : "friends"} onOpen={onOpenFriends} />
        {streak && <Count value={streak.current} label="day streak" icon="🔥" />}
      </ul>
      {user.bio && (
        <p data-testid="bio" className="col-span-2 mt-4 whitespace-pre-line [overflow-wrap:anywhere] sm:col-span-1 sm:col-start-2 sm:mt-3">
          {user.bio}
        </p>
      )}
      <div className="col-span-2 mt-4 sm:col-span-1 sm:col-start-2">
        {relation === "self" ? (
          <div className="flex flex-wrap gap-3">
            <Link href="/profile/settings" className={button}>
              Edit profile
            </Link>
            <button type="button" aria-haspopup="dialog" onClick={onShare} className={button}>
              Share profile
            </button>
          </div>
        ) : (
          <FriendButton person={user} relation={relation} onChanged={onRelationChanged} />
        )}
      </div>
    </header>
  );
}

/** A message in place of the profile. On phones it keeps clear of the Back button on the same line. */
function ProfileMessage({ children }: { children: ReactNode }) {
  return <p className="text-ink-soft max-sm:py-2.5 max-sm:pl-11">{children}</p>;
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
  const [friendsOpen, setFriendsOpen] = useState(false);
  const [shareOpen, setShareOpen] = useState(false);
  const frontEndUrl = process.env.NEXT_PUBLIC_FRONTEND_URL;
  // Asked for at the same time as the profile below, so neither waits for the other. For a stranger the server refuses it.
  const history = useUserHistory(userId);
  const { reload: reloadHistory } = history;
  /** Whether you may see the private part; null until the profile has loaded. */
  const maySeeAll = data && (data.relation === "self" || data.relation === "friends");

  // If you became friends while the page was open, the history was refused earlier, so ask again.
  const couldSeeAll = useRef(maySeeAll);
  useEffect(() => {
    if (couldSeeAll.current === false && maySeeAll) reloadHistory();
    couldSeeAll.current = maySeeAll;
  }, [maySeeAll, reloadHistory]);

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

  if (problem === "missing") return <ProfileMessage>This profile doesn&apos;t exist.</ProfileMessage>;
  // A failed reload keeps what is on screen; it is still correct apart from the counts.
  if (!data) return <ProfileMessage>{problem ? "Couldn't load this profile. Please refresh the page." : "Loading profile..."}</ProfileMessage>;
  const { user, relation } = data;

  /** Applies the new relation at once (so private data disappears without waiting), then reloads the rest. */
  const changeRelation = (next: Relation) => {
    setData({ ...data, relation: next, streak: null });
    setReloadKey((k) => k + 1);
    onChanged?.();
  };
  /**
   * Reloads the counts after an unfriend in the pop-up. Not "minus one": the pop-up loads a fresh list, so the count
   * from when the page loaded can already be outdated.
   */
  const reloadCounts = () => setReloadKey((k) => k + 1);

  return (
    <>
      <div className="space-y-6">
        <ProfileHeader
          data={data}
          onRelationChanged={changeRelation}
          onOpenFriends={maySeeAll ? () => setFriendsOpen(true) : undefined}
          onShare={() => setShareOpen(true)}
        />
        {maySeeAll ? (
          <PrivatePart history={history} ownerName={relation === "self" ? undefined : user.username} />
        ) : (
          <div className="rounded-xl border border-line bg-cream-light px-4 py-6 text-center">
            <p className="font-heading text-xl font-semibold">Only friends can see more</p>
            <p className="mt-1 text-ink-soft [overflow-wrap:anywhere]">
              Become friends to see {user.username}&apos;s streak, favorites, history and friends.
            </p>
          </div>
        )}
      </div>
      {friendsOpen && maySeeAll && (
        <FriendsDialog userId={userId} isOwn={relation === "self"} onClose={() => setFriendsOpen(false)} onUnfriended={reloadCounts} />
      )}
      {shareOpen && <ShareProfileDialog user={user} onClose={() => setShareOpen(false)} />}
    </>
  );
}

/**
 * The profile page's content (SystemDesign.md #42, #43): photo, name, rating and friend counts, bio and
 * friend button for everyone; streak, favorites, history and friends for friends and yourself. The server enforces
 * who sees what: the page always asks for the history too, to save waiting, and a stranger's request is refused.
 *
 * The `key` makes React build a fresh component for another person, so nothing of the previous one (loaded
 * ratings, open pop-up) can stay on screen.
 * Side effects: GET /api/users/:userId/profile and the history, at the same time (and friends, once the pop-up opens).
 */
function PublicProfile(props: PublicProfileProps) {
  return <Profile key={props.userId} {...props} />;
}

export default PublicProfile;
