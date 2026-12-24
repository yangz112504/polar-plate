import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useId, useRef, useState } from "react";
import { avatarColors, avatarLetter } from "@/lib/avatar";
import { authFetch } from "@/lib/authFetch";
import { useBadgeCount } from "@/lib/useBadgeCount";

interface UserBadgeProps {
  /** Called when "Log out" is pressed; the parent decides what logging out does. */
  onLogout: () => void;
  /** Change it to refresh the counts, e.g. after a message was read or a friend request answered. */
  refreshKey?: number;
}

/**
 * The number next to a menu item (at most "99+"); nothing when it is 0.
 * @param count How many items are waiting.
 */
function CountPill({ count }: { count: number }) {
  if (count === 0) return null;
  return <span className="rounded-full bg-brick px-2 py-px text-[13px] font-semibold tabular-nums text-cream">{count > 99 ? "99+" : count}</span>;
}

/**
 * The account button in the header: a colored circle with the user's first letter that opens a small
 * menu (full username, Profile, Settings, Friends, Messages, History, Log out). A dot on the circle means unread messages or friend requests. This is the "disclosure" pattern: a button with
 * `aria-expanded` that shows or hides a panel, simpler and more robust than a full ARIA menu.
 * The menu closes on Escape (focus goes back to the button), on a click outside, when keyboard focus
 * moves out of it, when Settings is clicked, and when the route changes. Loads the user from GET /api/users/me with the saved
 * token; if that fails the circle stays empty but Log out still works, so nobody gets stranded.
 * Side effects: requests for the user and the two counts (errors go to the console); document listeners while open.
 */
function UserBadge({ onLogout, refreshKey = 0 }: UserBadgeProps) {
  const [user, setUser] = useState<{ id: string; username: string } | null>(null);
  const [open, setOpen] = useState(false);
  const wrapperRef = useRef<HTMLSpanElement>(null);
  const triggerRef = useRef<HTMLButtonElement>(null);
  const menuId = useId();
  const pathname = usePathname();
  const frontEndUrl = process.env.NEXT_PUBLIC_FRONTEND_URL;

  useEffect(() => {
    if (!localStorage.getItem("authToken")) return;
    // Set on unmount so a late response doesn't update a component that is gone.
    let cancelled = false;
    async function fetchUser() {
      try {
        const res = await authFetch(`${frontEndUrl}/api/users/me`);
        const data = await res.json();
        if (!res.ok) throw new Error(data.message || `HTTP error! status ${res.status}`);
        if (!cancelled) setUser({ id: data.user.id, username: data.user.username });
      } catch (err) {
        console.error("Error fetching user:", err instanceof Error ? err.message : err);
      }
    }
    fetchUser();
    return () => {
      cancelled = true;
    };
  }, [frontEndUrl]);

  const unread = useBadgeCount("/api/messages/unread-count", refreshKey);
  const requests = useBadgeCount("/api/friends/requests/count", refreshKey);
  const label = [
    "Account menu",
    unread > 0 && `${unread} unread ${unread === 1 ? "message" : "messages"}`,
    requests > 0 && `${requests} friend ${requests === 1 ? "request" : "requests"}`,
  ]
    .filter(Boolean)
    .join(", ");

  // A page change (e.g. after following the Settings link) should not leave the menu hanging open.
  useEffect(() => {
    setOpen(false);
  }, [pathname]);

  // While open: close on Escape and on a press anywhere outside the badge.
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        setOpen(false);
        triggerRef.current?.focus();
      }
    };
    const onPointerDown = (e: PointerEvent) => {
      if (!wrapperRef.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("keydown", onKeyDown);
    document.addEventListener("pointerdown", onPointerDown);
    return () => {
      document.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("pointerdown", onPointerDown);
    };
  }, [open]);

  const { bg, fg } = avatarColors(user?.id ?? "");
  const itemClass =
    "flex min-h-11 w-full cursor-pointer items-center rounded-md px-3 text-left text-[15px] font-medium text-ink " +
    "transition-colors hover:bg-panel focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-brick";

  return (
    <span
      ref={wrapperRef}
      className="relative"
      // Close when Tab moves focus to something outside. A null relatedTarget (clicking plain text inside
      // the panel) is ignored on purpose, or clicking the username would close the menu.
      onBlur={(e) => {
        if (e.relatedTarget && !wrapperRef.current?.contains(e.relatedTarget as Node)) setOpen(false);
      }}
    >
      <button
        ref={triggerRef}
        type="button"
        aria-label={label}
        aria-expanded={open}
        aria-controls={open ? menuId : undefined}
        onClick={() => setOpen((o) => !o)}
        className="relative flex min-h-11 min-w-11 cursor-pointer items-center justify-center rounded-full
                   focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-cream"
      >
        {/* aria-hidden: the letter alone says nothing useful; the button's label says what it is. */}
        <span
          data-testid="user-badge-circle"
          title={user?.username}
          aria-hidden="true"
          style={{ backgroundColor: bg, color: fg }}
          className="flex h-9 w-9 items-center justify-center rounded-full font-heading text-lg font-semibold lg:h-10 lg:w-10"
        >
          {avatarLetter(user?.username)}
        </span>
        {/* Decoration only: the button's label already says the numbers. */}
        {unread + requests > 0 && (
          <span
            data-testid="unread-dot"
            aria-hidden="true"
            className="absolute right-0 top-0 h-3.5 w-3.5 rounded-full border-2 border-brick bg-white"
          />
        )}
      </button>

      {open && (
        <div
          id={menuId}
          data-testid="user-menu"
          className="absolute right-0 top-full z-50 mt-2 w-56 rounded-lg border border-line bg-cream-light p-1.5 text-ink shadow-lg"
        >
          {user && (
            <div className="border-b border-line px-3 pb-2 pt-1.5">
              <p className="text-xs text-ink-soft">Signed in as</p>
              <p className="break-all font-heading text-base font-semibold">{user.username}</p>
            </div>
          )}
          {/* Only once the id is known, because the address needs it. */}
          {user && (
            <Link href={`/people/${user.id}`} onClick={() => setOpen(false)} className={`${itemClass} mt-1`}>
              Profile
            </Link>
          )}
          {/* Closes the menu itself: when already on the settings page the pathname does not change, so the route-change rule never fires. */}
          <Link href="/profile/settings" onClick={() => setOpen(false)} className={itemClass}>
            Settings
          </Link>
          <Link href="/profile/friends" onClick={() => setOpen(false)} className={`${itemClass} justify-between`}>
            Friends
            <CountPill count={requests} />
          </Link>
          <Link href="/profile/messages" onClick={() => setOpen(false)} className={`${itemClass} justify-between`}>
            Messages
            <CountPill count={unread} />
          </Link>
          <Link href="/profile/history" onClick={() => setOpen(false)} className={itemClass}>
            History
          </Link>
          <button type="button" onClick={onLogout} className={itemClass}>
            Log out
          </button>
        </div>
      )}
    </span>
  );
}

export default UserBadge;
