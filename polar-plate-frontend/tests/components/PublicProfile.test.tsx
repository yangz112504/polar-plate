import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import PublicProfile from "@/components/profile/PublicProfile";

// Step 11, slice 3: the profile page /people/<id> (layout A, tabs). The server decides what a viewer may
// see; these tests check that the page shows it, and never asks for private data it would be refused.
vi.mock("react-toastify", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

type Relation = "self" | "none" | "outgoing" | "incoming" | "friends";
const STREAK = { current: 9, longest: 21, ratedToday: false };

/** One GET .../profile answer. The streak is only sent to friends and the owner, like the real server. */
const profile = (relation: Relation, over: object = {}) => ({
  user: { id: "u-ann", username: "ann", bio: "Brunch loyalist." },
  friendCount: 2,
  relation,
  streak: relation === "self" || relation === "friends" ? STREAK : null,
  ...over,
});
/** One history entry; `n` makes the meal unique and is its dish. */
const entry = (n: string, isFavorite = false) => ({
  mealId: `m-${n}`, serviceDate: "2026-11-12", hall: "Thorne", mealType: "Lunch",
  items: [{ category: "Main Course", items: [`Dish ${n}`] }], score: 4.5, ratedAt: "2026-11-12T17:00:00.000Z", isFavorite,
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
      const relation = method === "DELETE" ? "none" : "outgoing";
      profiles["u-ann"] = profile(relation); // what the next GET will say
      return answer({ userId: "u-ann", relation });
    }
    const [, id, part] = /users\/([^/]+)\/(\w+)$/.exec(u.pathname) ?? [];
    if (part === "profile") {
      if (opts.profileStatus) return answer({ message: "boom" }, opts.profileStatus);
      return profiles[id] ? answer(profiles[id]) : answer({ message: "User not found" }, 404);
    }
    if (part === "history") {
      const offset = Number(u.searchParams.get("offset") ?? 0);
      return answer({ entries: entries.slice(offset, offset + Number(u.searchParams.get("limit"))), total: entries.length });
    }
    return answer({ friends: [{ id: "u-fay", username: "fay" }, { id: "u-sam", username: "sam" }] });
  });
  return calls;
}
const region = (name: string) => screen.findByRole("region", { name });
const tab = (name: string) => screen.findByRole("tab", { name });

beforeEach(() => localStorage.setItem("authToken", "t"));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  localStorage.clear();
});

describe("PublicProfile: someone who is not a friend", () => {
  it("shows the card and a way to add them, explains the rest, and requests nothing private", async () => {
    const calls = mockApi({ profiles: { "u-ann": profile("none") } });
    render(<PublicProfile userId="u-ann" />);
    expect(await screen.findByRole("heading", { name: "ann" })).toBeInTheDocument();
    expect(screen.getByText("Brunch loyalist.")).toBeInTheDocument();
    expect(screen.getByText("2 friends")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Add ann as a friend" })).toBeInTheDocument();
    expect(screen.getByText("Only friends can see more")).toBeInTheDocument();
    expect(screen.queryByRole("tab")).not.toBeInTheDocument();
    expect(calls).toEqual(["GET /api/users/u-ann/profile"]);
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

  it("leaves the bio out when there is none, says '1 friend', and shows markup as plain text", async () => {
    const user = { id: "u-ann", username: "ann", bio: null as string | null };
    const profiles: Record<string, object> = { "u-ann": profile("none", { user, friendCount: 1 }) };
    mockApi({ profiles });
    const { container, unmount } = render(<PublicProfile userId="u-ann" />);
    expect(await screen.findByText("1 friend")).toBeInTheDocument();
    expect(container.querySelector("[data-testid=bio]")).toBeNull();
    unmount();
    profiles["u-ann"] = profile("none", { user: { ...user, bio: "<img src=x>" } });
    const second = render(<PublicProfile userId="u-ann" />);
    expect(await screen.findByText("<img src=x>")).toBeInTheDocument();
    expect(second.container.querySelector("img")).toBeNull();
  });
});

describe("PublicProfile: a friend", () => {
  it("shows streak (without a nudge), favorites, and history on the first tab", async () => {
    mockApi({ profiles: { "u-ann": profile("friends") }, entries: [entry("fav", true), entry("one"), entry("two")] });
    render(<PublicProfile userId="u-ann" />);
    const streak = await region("Streak");
    expect(streak).toHaveTextContent("9-day streak");
    expect(streak).toHaveTextContent("Best: 21 days");
    expect(streak).not.toHaveTextContent(/rate today/i); // that nudge is for the owner
    expect(await within(await region("Favorites")).findByText("Dish fav")).toBeInTheDocument();
    expect(await tab("History")).toHaveAttribute("aria-selected", "true");
    const history = await region("History");
    expect(within(history).getByText("Dish one")).toBeInTheDocument();
    expect(within(history).queryByText("Dish fav")).not.toBeInTheDocument(); // not listed twice
  });

  it("is read-only: no way to pin or delete their ratings", async () => {
    mockApi({ profiles: { "u-ann": profile("friends") }, entries: [entry("one")] });
    render(<PublicProfile userId="u-ann" />);
    await screen.findByText("Dish one");
    expect(screen.queryByRole("button", { name: /actions for/i })).not.toBeInTheDocument();
  });

  it("the Friends tab loads their friends when opened, each linking to a profile", async () => {
    const calls = mockApi({ profiles: { "u-ann": profile("friends") }, entries: [entry("one")] });
    render(<PublicProfile userId="u-ann" />);
    await screen.findByText("Dish one");
    expect(calls).not.toContain("GET /api/users/u-ann/friends");
    await userEvent.click(await tab("Friends"));
    expect(await screen.findByRole("link", { name: "fay" })).toHaveAttribute("href", "/people/u-fay");
    expect(screen.getByRole("link", { name: "sam" })).toBeInTheDocument();
    expect(screen.queryByText("Dish one")).not.toBeInTheDocument();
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
    expect(screen.queryByRole("region", { name: "Streak" })).not.toBeInTheDocument();
  });
});

describe("PublicProfile: your own, and problems", () => {
  it("shows everything on your own page, with a link to edit the bio instead of a friend button", async () => {
    mockApi({ profiles: { "u-ann": profile("self") }, entries: [entry("one")] });
    render(<PublicProfile userId="u-ann" />);
    expect(await screen.findByRole("link", { name: "Edit bio" })).toHaveAttribute("href", "/profile/settings");
    expect(await screen.findByText("Dish one")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /friend/i })).not.toBeInTheDocument();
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
