"use client";

import { Search, X } from "lucide-react";
import Link from "next/link";
import { useEffect, useId, useRef, useState, type MouseEvent, type PointerEvent } from "react";
import FriendButton from "@/components/FriendButton";
import Avatar from "@/components/profile/Avatar";
import { authFetch } from "@/lib/authFetch";
import type { Person } from "@/lib/usePeopleSearch";

interface FriendListBodyProps {
  friends: Person[];
  /** Given only on your own list: shows Unfriend, and is called once the server confirmed it. */
  onUnfriended?: (person: Person) => void;
}

/**
 * The search box and the friends below it. The search only filters the list that is already here
 * (*client-side filtering*), so it needs no request; finding new people is not its job (SystemDesign.md #43).
 * @param props.friends Everyone on the list, in the server's order.
 * @param props.onUnfriended See `FriendListBodyProps`.
 */
function FriendListBody({ friends, onUnfriended }: FriendListBodyProps) {
  const [text, setText] = useState("");
  const query = text.trim().toLowerCase();
  const shown = friends.filter((f) => f.username.toLowerCase().includes(query));

  if (friends.length === 0) {
    return (
      <div className="px-4 py-6 text-center text-ink-soft">
        <p>No friends yet</p>
        {onUnfriended && (
          <Link
            href="/dashboard?tab=people"
            className="mt-3 inline-flex min-h-11 items-center rounded-md border border-brick px-5 text-[15px] font-medium text-brick transition-colors
                       hover:bg-brick/10 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-brick"
          >
            Find people
          </Link>
        )}
      </div>
    );
  }
  return (
    <>
      <div className="relative flex-none px-4 pt-3">
        <Search aria-hidden="true" className="pointer-events-none absolute left-7 top-[25px] h-5 w-5 text-ink-soft" />
        <input
          type="search"
          aria-label="Search username"
          placeholder="Search username"
          autoComplete="off"
          // Phones would otherwise capitalize or "correct" a username.
          autoCapitalize="none"
          spellCheck={false}
          maxLength={20}
          value={text}
          onChange={(e) => setText(e.target.value)}
          className="h-11 w-full rounded-lg border border-line bg-white pl-10 pr-3 text-base focus:outline-none focus:ring-2 focus:ring-brick"
        />
      </div>
      {/* Always on the page, even when empty: screen readers only announce changes to a live region they know. */}
      <p role="status" className="flex-none px-4 pt-2 text-center text-ink-soft">
        {shown.length === 0 && "No one found."}
      </p>
      <ul className="min-h-0 flex-1 divide-y divide-line overflow-y-auto overscroll-contain px-4 pb-3">
        {shown.map((f) => (
          <li key={f.id} className="flex flex-wrap items-center gap-x-3 gap-y-2 py-2">
            <Avatar person={f} className="h-9 w-9 text-lg" />
            {/* min-w-24: a long name wraps the button onto the next line instead of shrinking to nothing. */}
            <Link
              href={`/people/${f.id}`}
              className="flex min-h-11 min-w-24 flex-1 items-center font-semibold underline-offset-2 [overflow-wrap:anywhere] hover:underline
                         focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-brick"
            >
              {f.username}
            </Link>
            {/* Everyone here is a friend, so the only change this button can report is "no longer one". */}
            {onUnfriended && <FriendButton person={f} relation="friends" onChanged={() => onUnfriended(f)} inlineErrors />}
          </li>
        ))}
      </ul>
    </>
  );
}

interface FriendsDialogProps {
  /** Whose friends to show. */
  userId: string;
  /** True on your own profile: each friend then gets an Unfriend button. */
  isOwn: boolean;
  onClose: () => void;
  /** Called after someone was unfriended, so the header's count can follow. */
  onUnfriended: () => void;
}

/**
 * The pop-up with someone's friends, opened from the count in the profile header (SystemDesign.md #43). Mount
 * it to open it, unmount it to close it. Like `CommentsSheet`, it is the browser's own `<dialog>` opened with
 * `showModal()`, which gives a focus trap, Escape and a backdrop without a library.
 * Side effects: GET /api/users/:userId/friends when it opens, so the list is fresh every time.
 */
function FriendsDialog({ userId, isOwn, onClose, onUnfriended }: FriendsDialogProps) {
  const [friends, setFriends] = useState<Person[] | null>(null); // null until loaded
  const [failed, setFailed] = useState(false);
  const dialogRef = useRef<HTMLDialogElement>(null);
  const pressStartedOnBackdrop = useRef(false);
  const titleId = useId();
  const frontEndUrl = process.env.NEXT_PUBLIC_FRONTEND_URL;

  useEffect(() => {
    const dialog = dialogRef.current;
    if (dialog && !dialog.open) dialog.showModal();
  }, []);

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

  /** Remembers whether a press began on the backdrop, which the browser reports as the `<dialog>` itself. */
  function onPointerDown(e: PointerEvent<HTMLDialogElement>) {
    pressStartedOnBackdrop.current = e.target === e.currentTarget;
  }

  /** Closes on a backdrop click, but not when selecting text in the search box merely ended out there. */
  function onClick(e: MouseEvent<HTMLDialogElement>) {
    if (e.target === e.currentTarget && pressStartedOnBackdrop.current) onClose();
    pressStartedOnBackdrop.current = false;
  }

  /** Takes someone off the list. Uses the latest list, because two people can be removed at once. */
  function remove(person: Person) {
    setFriends((current) => current && current.filter((f) => f.id !== person.id));
    onUnfriended();
  }

  return (
    <dialog
      ref={dialogRef}
      aria-labelledby={titleId}
      onClose={onClose}
      onPointerDown={onPointerDown}
      onClick={onClick}
      // m-auto centers it. The height is fixed, so the pop-up doesn't shrink and jump while the search filters.
      className="m-auto flex h-[min(32rem,85dvh)] w-[calc(100%-2rem)] max-w-md flex-col overflow-hidden rounded-2xl bg-cream-light p-0
                 text-ink shadow-[0_8px_32px_rgba(35,31,32,0.3)] backdrop:bg-ink/50"
    >
      <div className="flex flex-none items-center justify-between border-b border-line py-1 pl-4 pr-2">
        <h2 id={titleId} className="text-xl font-semibold text-brick">
          Friends
        </h2>
        <button
          type="button"
          aria-label="Close friends"
          onClick={onClose}
          className="flex h-11 w-11 cursor-pointer items-center justify-center rounded-full text-ink-soft transition-colors
                     hover:bg-panel focus-visible:outline-2 focus-visible:outline-brick"
        >
          <X aria-hidden="true" className="h-5 w-5" />
        </button>
      </div>
      {friends ? (
        <FriendListBody friends={friends} onUnfriended={isOwn ? remove : undefined} />
      ) : (
        <p className="px-4 py-6 text-center text-ink-soft">{failed ? "Couldn't load the friends list." : "Loading friends..."}</p>
      )}
    </dialog>
  );
}

export default FriendsDialog;
