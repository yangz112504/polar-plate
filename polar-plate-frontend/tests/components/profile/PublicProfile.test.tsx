import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import PublicProfile from "@/components/profile/PublicProfile";

// Step 11, slice 3, with the Instagram-style header of Step 12: the profile page /people/<id>. The server decides what a viewer may
// see; these tests check that the page shows it. Since Step 17 the page asks for the history at the same time as the profile, so a stranger's
// request is refused (404), which is normal and not an error.
vi.mock("react-toastify", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

type Relation = "self" | "none" | "outgoing" | "incoming" | "friends";
const STREAK = { current: 9, longest: 21, ratedToday: false };

/** One GET .../profile answer. The streak is only sent to friends and the owner, like the real server. */
const profile = (relation: Relation, over: object = {}) => ({
  user: { id: "u-ann", username: "ann", bio: "Brunch loyalist." },
  friendCount: 2,
  ratingCount: 68,
  relation,
  streak: relation === "self" || relation === "friends" ? STREAK : null,
  ...over,
});
/** One history entry; `n` makes the meal unique and is its dish. */
const entry = (n: string, isFavorite = false) => ({
  ratingId: `r-${n}`, commentCount: 0, mealId: `m-${n}`, serviceDate: "2026-11-12", hall: "Thorne", mealType: "Lunch",
  items: [{ category: "Main Course", items: [`Dish ${n}`] }, { category: "Soup", items: [`Soup ${n}`] }], score: 4.5, ratedAt: "2026-11-12T17:00:00.000Z", isFavorite,
});

/** Fake server. `profiles` maps a user id to the answer; missing = 404. `entries` is the owner's whole history. */
function mockApi(opts: { profiles: Record<string, object>; entries?: object[]; profileStatus?: number }) {
  const { profiles, entries = [] } = opts;
  const calls: string[] = [];
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    const u = new URL(url, "http://x");
    const method = init?.method ?? "GET";
    calls.push(`${method} ${u.pathname.replace(/^.*(?=\/api\/)/, "")}`);
    const answer = (body: object, status = 200) => ({ ok: status < 400, status, json: async () => body });
    if (method !== "GET") {
      const relation = method === "DELETE" ? "none" : u.pathname.endsWith("/accept") ? "friends" : "outgoing";
      profiles["u-ann"] = profile(relation); // what the next GET will say
      return answer({ userId: "u-ann", relation });
    }
    const [, id, part] = /users\/([^/]+)\/(\w+)$/.exec(u.pathname) ?? [];
    if (part === "profile") {
      if (opts.profileStatus) return answer({ message: "boom" }, opts.profileStatus);
      return profiles[id] ? answer(profiles[id]) : answer({ message: "User not found" }, 404);
    }
    if (part === "history") {
      // Like the real server: only for friends and the owner.
      const relation = (profiles[id] as { relation?: Relation } | undefined)?.relation;
      if (relation !== "friends" && relation !== "self") return answer({ message: "Only friends can see this" }, 404);
      const offset = Number(u.searchParams.get("offset") ?? 0);
      return answer({ entries: entries.slice(offset, offset + Number(u.searchParams.get("limit"))), total: entries.length });
    }
    return answer({ friends: [{ id: "u-fay", username: "fay" }, { id: "u-sam", username: "sam" }] });
  });
  return calls;
}
const region = (name: string) => screen.findByRole("region", { name });
/** The header's numbers, in order, e.g. ["68 ratings", "2 friends"]. The flame is decoration, so it is dropped. */
const numbers = async () =>
  within(await screen.findByRole("list", { name: "Profile numbers" }))
    .getAllByRole("listitem")
    .map((li) => li.textContent?.replace("🔥", "").replace(/\s+/g, " ").trim());
/** True if `a` comes before `b` on the page. */
const isBefore = (a: HTMLElement, b: HTMLElement) => Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);

/** The list item of the rating with "Dish <n>", and its three-dot button. */
const row = async (n: string) => (await screen.findByText(`Dish ${n}`)).closest("li")!;
const dots = async (n: string) => within(await row(n)).getByRole("button", { name: /^Actions for Thorne Lunch/ });

beforeEach(() => localStorage.setItem("authToken", "t"));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  localStorage.clear();
});

describe("PublicProfile: the header", () => {
  it("has the username as the page's one main heading", async () => {
    mockApi({ profiles: { "u-ann": profile("none") } });
    render(<PublicProfile userId="u-ann" />);
    // One, not two: the phone and desktop layouts must share it, or screen readers hear the name twice.
    expect(await screen.findAllByRole("heading", { level: 1 })).toHaveLength(1);
    expect(screen.getByRole("heading", { level: 1 })).toHaveTextContent("ann");
  });

  it("shows ratings, friends and streak, in that order, to a friend and to yourself", async () => {
    for (const relation of ["friends", "self"] as const) {
      mockApi({ profiles: { "u-ann": profile(relation) } });
      const { unmount } = render(<PublicProfile userId="u-ann" />);
      expect(await numbers()).toEqual(["68 ratings", "2 friends", "9 day streak"]);
      unmount();
    }
  });

  it("shows a stranger the ratings and friends counts, but no streak", async () => {
    mockApi({ profiles: { "u-ann": profile("none") } });
    render(<PublicProfile userId="u-ann" />);
    expect(await numbers()).toEqual(["68 ratings", "2 friends"]);
  });

  it("uses the singular for 1, and shows zeros", async () => {
    const one = { friendCount: 1, ratingCount: 1, streak: { current: 1, longest: 1, ratedToday: true } };
    const zero = { friendCount: 0, ratingCount: 0, streak: { current: 0, longest: 0, ratedToday: false } };
    mockApi({ profiles: { "u-ann": profile("friends", one) } });
    const { unmount } = render(<PublicProfile userId="u-ann" />);
    expect(await numbers()).toEqual(["1 rating", "1 friend", "1 day streak"]);
    unmount();
    mockApi({ profiles: { "u-ann": profile("friends", zero) } });
    render(<PublicProfile userId="u-ann" />);
    expect(await numbers()).toEqual(["0 ratings", "0 friends", "0 day streak"]);
  });

  it("puts the name first, then the numbers, the bio, and the button under the bio", async () => {
    for (const [relation, role, name] of [["self", "link", "Edit profile"], ["none", "button", "Add ann as a friend"]] as const) {
      mockApi({ profiles: { "u-ann": profile(relation) } });
      const { unmount } = render(<PublicProfile userId="u-ann" />);
      const inOrder = [
        await screen.findByRole("heading", { level: 1 }),
        screen.getByRole("list", { name: "Profile numbers" }),
        screen.getByText("Brunch loyalist."),
        screen.getByRole(role, { name }),
      ];
      inOrder.slice(1).forEach((el, i) => expect(isBefore(inOrder[i], el)).toBe(true));
      unmount();
    }
  });
});

describe("PublicProfile: someone who is not a friend", () => {
  it("shows the card and a way to add them, and explains the rest", async () => {
    const calls = mockApi({ profiles: { "u-ann": profile("none") } });
    render(<PublicProfile userId="u-ann" />);
    expect(await screen.findByRole("heading", { name: "ann" })).toBeInTheDocument();
    expect(screen.getByText("Brunch loyalist.")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add ann as a friend" })).toBeInTheDocument();
    expect(screen.getByText("Only friends can see more")).toBeInTheDocument();
    expect(screen.queryByRole("tab")).not.toBeInTheDocument();
    expect([...calls].sort()).toEqual(["GET /api/users/u-ann/history", "GET /api/users/u-ann/profile"]);
  });

  it("treats the refused history as normal: no error on the page or in the console", async () => {
    const logged = vi.spyOn(console, "error").mockImplementation(() => {});
    const calls = mockApi({ profiles: { "u-ann": profile("none") } });
    render(<PublicProfile userId="u-ann" />);
    await screen.findByText("Only friends can see more");
    await waitFor(() => expect(calls).toContain("GET /api/users/u-ann/history"));
    expect(screen.queryByText(/couldn't load/i)).not.toBeInTheDocument();
    expect(logged).not.toHaveBeenCalled();
  });

  it("loads the history again after you accept their request", async () => {
    mockApi({ profiles: { "u-ann": profile("incoming") }, entries: [entry("one")] });
    render(<PublicProfile userId="u-ann" />);
    await userEvent.click(await screen.findByRole("button", { name: "Accept ann" }));
    expect(await screen.findByText("Dish one")).toBeInTheDocument();
    expect(screen.queryByText(/couldn't load/i)).not.toBeInTheDocument();
  });

  it("offers Accept and Decline when they asked you", async () => {
    mockApi({ profiles: { "u-ann": profile("incoming") } });
    render(<PublicProfile userId="u-ann" />);
    expect(await screen.findByRole("button", { name: "Accept ann" })).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Decline ann" })).toBeInTheDocument();
    expect(screen.getByText("Only friends can see more")).toBeInTheDocument();
  });

  it("after sending a request, the button changes and the page can refresh the badge", async () => {
    mockApi({ profiles: { "u-ann": profile("none") } });
    const onChanged = vi.fn();
    render(<PublicProfile userId="u-ann" onChanged={onChanged} />);
    await userEvent.click(await screen.findByRole("button", { name: "Add ann as a friend" }));
    expect(await screen.findByRole("button", { name: "Cancel request to ann" })).toBeInTheDocument();
    expect(onChanged).toHaveBeenCalledTimes(1);
  });

  it("leaves the bio out when there is none, and shows markup as plain text", async () => {
    const user = { id: "u-ann", username: "ann", bio: null as string | null };
    const profiles: Record<string, object> = { "u-ann": profile("none", { user }) };
    mockApi({ profiles });
    const { container, unmount } = render(<PublicProfile userId="u-ann" />);
    await screen.findByRole("heading", { name: "ann" });
    expect(container.querySelector("[data-testid=bio]")).toBeNull();
    unmount();
    profiles["u-ann"] = profile("none", { user: { ...user, bio: "<img src=x>" } });
    const second = render(<PublicProfile userId="u-ann" />);
    expect(await screen.findByText("<img src=x>")).toBeInTheDocument();
    expect(second.container.querySelector("img")).toBeNull();
  });
});

describe("PublicProfile: a friend", () => {
  it("shows favorites, then history, without tabs; the big streak banner is gone", async () => {
    mockApi({ profiles: { "u-ann": profile("friends") }, entries: [entry("fav", true), entry("one"), entry("two")] });
    render(<PublicProfile userId="u-ann" />);
    expect(await within(await region("Favorites")).findByText("Dish fav")).toBeInTheDocument();
    const history = await region("History");
    expect(within(history).getByRole("heading", { level: 2, name: "History" })).toBeInTheDocument();
    expect(isBefore(await region("Favorites"), history)).toBe(true);
    expect(screen.queryByRole("tab")).not.toBeInTheDocument(); // friends are in the pop-up: FriendsDialog.test.tsx
    expect(within(history).getByText("Dish one")).toBeInTheDocument();
    expect(within(history).queryByText("Dish fav")).not.toBeInTheDocument(); // not listed twice
    expect(screen.queryByRole("region", { name: "Streak" })).not.toBeInTheDocument(); // it stays on the History page
  });

  // Step 12, slice 7: ratings on a profile get the three dots too, but only to look at the menu.
  it("the three dots offer only the full menu, on a friend's page and on your own: no pin, no delete", async () => {
    for (const relation of ["friends", "self"] as const) {
      mockApi({ profiles: { "u-ann": profile(relation) }, entries: [entry("fav", true), entry("one")] });
      const { unmount } = render(<PublicProfile userId="u-ann" />);
      for (const n of ["fav", "one"]) {
        await userEvent.click(await dots(n));
        const inRow = within(await row(n));
        expect(inRow.getAllByRole("button")).toHaveLength(3); // the dots, the one item, and "Comments" (Step 14)
        await userEvent.click(inRow.getByRole("button", { name: "View full menu" }));
        expect(inRow.getByText(`Soup ${n}`)).toBeInTheDocument();
      }
      await userEvent.click(await dots("one"));
      await userEvent.click(screen.getByRole("button", { name: "Show main dishes only" }));
      expect(screen.queryByText("Soup one")).not.toBeInTheDocument();
      expect(screen.getByText("Soup fav")).toBeInTheDocument(); // the other rating is left alone
      unmount();
    }
  });

  it("one three-dot menu is open at a time; Escape and a press outside close it", async () => {
    mockApi({ profiles: { "u-ann": profile("friends") }, entries: [entry("one"), entry("two")] });
    render(<PublicProfile userId="u-ann" />);
    const items = () => screen.queryAllByRole("button", { name: "View full menu" });
    await userEvent.click(await dots("one"));
    await userEvent.click(await dots("two"));
    expect(items()).toHaveLength(1);
    expect(await dots("one")).toHaveAttribute("aria-expanded", "false");
    await userEvent.keyboard("{Escape}");
    expect(items()).toHaveLength(0);
    expect(await dots("two")).toHaveFocus();
    await userEvent.click(await dots("one"));
    await userEvent.click(screen.getByRole("heading", { level: 1 }));
    expect(items()).toHaveLength(0);
  });

  it("'Show more' adds the next ratings below, until all are shown", async () => {
    const entries = [entry("fav", true), ...Array.from({ length: 24 }, (_, i) => entry(String(i + 1)))];
    mockApi({ profiles: { "u-ann": profile("friends") }, entries });
    render(<PublicProfile userId="u-ann" />);
    await screen.findByText("Dish 19"); // 20 per request: the favorite and 19 others
    expect(screen.queryByText("Dish 20")).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Show more" }));
    expect(await screen.findByText("Dish 24")).toBeInTheDocument();
    expect(screen.getByText("Dish 1")).toBeInTheDocument();
    expect(screen.getByText("Dish fav")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "Show more" })).not.toBeInTheDocument();
  });

  // Asked for by the owner 2026-12-24: like the History page.
  it("groups the history by day; favorites keep the date on the card", async () => {
    const on = (serviceDate: string, e: ReturnType<typeof entry>) => ({ ...e, serviceDate });
    const entries = [on("2026-12-20", entry("fav", true)), on("2026-12-24", entry("one")), on("2026-12-24", entry("two")), on("2026-12-23", entry("three"))];
    mockApi({ profiles: { "u-ann": profile("friends") }, entries });
    render(<PublicProfile userId="u-ann" />);
    const day = within(await region("December 24, 2026"));
    expect(day.getByText("Dish one")).toBeInTheDocument();
    expect(day.getByText("Dish two")).toBeInTheDocument();
    expect(day.queryByText("Dec 24, 2026")).not.toBeInTheDocument();
    const history = within(await region("History"));
    expect(history.getAllByRole("region")).toHaveLength(2);
    expect(within(await region("December 23, 2026")).getByText("Dish three")).toBeInTheDocument();
    expect(within(await region("Favorites")).getByText("Dec 20, 2026")).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "December 20, 2026" })).not.toBeInTheDocument();
  });

  it("'Show more' adds to a day that was cut off, instead of showing that day twice", async () => {
    // 20 per request, all on the same day, so the 21st belongs under the heading that is already there.
    mockApi({ profiles: { "u-ann": profile("friends") }, entries: Array.from({ length: 21 }, (_, i) => entry(String(i + 1))) });
    render(<PublicProfile userId="u-ann" />);
    await screen.findByText("Dish 20");
    await userEvent.click(screen.getByRole("button", { name: "Show more" }));
    await screen.findByText("Dish 21");
    expect(screen.getAllByRole("region", { name: "November 12, 2026" })).toHaveLength(1);
  });

  it("hides Favorites when there are none, and says when nothing was rated", async () => {
    mockApi({ profiles: { "u-ann": profile("friends") }, entries: [] });
    render(<PublicProfile userId="u-ann" />);
    expect(await screen.findByText("No ratings yet.")).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Favorites" })).not.toBeInTheDocument();
  });

  it("unfriending hides everything private right away", async () => {
    mockApi({ profiles: { "u-ann": profile("friends") }, entries: [entry("one")] });
    render(<PublicProfile userId="u-ann" />);
    await screen.findByText("Dish one");
    await userEvent.click(screen.getByRole("button", { name: "Unfriend ann" }));
    await userEvent.click(screen.getByRole("button", { name: "Confirm" }));
    expect(await screen.findByText("Only friends can see more")).toBeInTheDocument();
    expect(screen.queryByText("Dish one")).not.toBeInTheDocument();
    expect(await numbers()).toEqual(["68 ratings", "2 friends"]); // the streak is private too
  });
});

// Step 17 (SystemDesign.md #52).
describe("PublicProfile: loading profile and history at the same time", () => {
  /** Fake server that holds back the answers until the test releases them, to control which one arrives first. */
  function mockSlowApi(relation: Relation) {
    const calls: string[] = [];
    const release: Record<string, () => void> = {};
    vi.stubGlobal("fetch", (url: string) => {
      const part = /(\w+)(\?.*)?$/.exec(url)![1];
      calls.push(part);
      const body = part === "profile" ? profile(relation) : { entries: [entry("one")], total: 1 };
      return new Promise((resolve) => (release[part] = () => resolve({ ok: true, status: 200, json: async () => body })));
    });
    return { calls, release };
  }

  it("asks for the history without waiting for the profile", async () => {
    const { calls } = mockSlowApi("friends");
    render(<PublicProfile userId="u-ann" />);
    await waitFor(() => expect([...calls].sort()).toEqual(["history", "profile"]));
  });

  it.each([["profile", "history"], ["history", "profile"]])("shows both when the %s arrives first", async (first, second) => {
    const { calls, release } = mockSlowApi("friends");
    render(<PublicProfile userId="u-ann" />);
    await waitFor(() => expect(calls).toHaveLength(2));
    release[first]();
    release[second]();
    expect(await screen.findByText("Dish one")).toBeInTheDocument();
    expect(screen.getByRole("heading", { level: 1, name: "ann" })).toBeInTheDocument();
  });

  // E.g. they unfriended you between the two answers: what the profile says decides.
  it("doesn't show a history that arrived if the profile says you are not friends", async () => {
    const { calls, release } = mockSlowApi("none");
    render(<PublicProfile userId="u-ann" />);
    await waitFor(() => expect(calls).toHaveLength(2));
    release.history();
    release.profile();
    expect(await screen.findByText("Only friends can see more")).toBeInTheDocument();
    expect(screen.queryByText("Dish one")).not.toBeInTheDocument();
  });
});

describe("PublicProfile: your own, and problems", () => {
  it("shows everything on your own page, with an Edit profile link instead of a friend button", async () => {
    mockApi({ profiles: { "u-ann": profile("self") }, entries: [entry("one")] });
    render(<PublicProfile userId="u-ann" />);
    expect(await screen.findByRole("link", { name: "Edit profile" })).toHaveAttribute("href", "/profile/settings");
    expect(await screen.findByText("Dish one")).toBeInTheDocument();
    // Not simply /friend/i: since Step 12 the "2 friends" count is a button too.
    expect(screen.queryByRole("button", { name: /as a friend|unfriend|request/i })).not.toBeInTheDocument();
  });

  it("moving to another person starts fresh, without the previous one's data", async () => {
    mockApi({
      profiles: { "u-ann": profile("friends"), "u-sam": profile("none", { user: { id: "u-sam", username: "sam", bio: null } }) },
      entries: [entry("one")],
    });
    const { rerender } = render(<PublicProfile userId="u-ann" />);
    await screen.findByText("Dish one");
    rerender(<PublicProfile userId="u-sam" />);
    expect(screen.queryByText("Dish one")).not.toBeInTheDocument();
    expect(await screen.findByRole("heading", { name: "sam" })).toBeInTheDocument();
  });

  it("tells a missing user apart from a failed load", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    mockApi({ profiles: {} });
    const { unmount } = render(<PublicProfile userId="u-gone" />);
    expect(await screen.findByText("This profile doesn't exist.")).toBeInTheDocument();
    unmount();
    mockApi({ profiles: {}, profileStatus: 500 });
    render(<PublicProfile userId="u-ann" />);
    expect(await screen.findByText(/couldn't load this profile/i)).toBeInTheDocument();
  });

  it("says so when the history can't be loaded, instead of 'No ratings yet.'", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubGlobal("fetch", async (url: string) =>
      url.endsWith("/profile")
        ? { ok: true, status: 200, json: async () => profile("friends") }
        : { ok: false, status: 500, json: async () => ({ message: "boom" }) });
    render(<PublicProfile userId="u-ann" />);
    expect(await screen.findByText(/couldn't load the ratings/i)).toBeInTheDocument();
    await waitFor(() => expect(screen.queryByText("No ratings yet.")).not.toBeInTheDocument());
  });
});
