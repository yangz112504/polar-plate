import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DiningHallMenu from "@/components/menu/DiningHallMenu";

// Step 18, slice 3: the People tab also shows all your friends (SystemDesign.md #53). Tested through the main page,
// because the account menu's "Friends" link must be able to open the tab.
vi.mock("react-toastify", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
// Next's router isn't running in tests. Like the real one, this reads the address each time the page renders.
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams(window.location.search) }));

const FAY = { id: "u-fay", username: "fay" };
const SAM = { id: "u-sam", username: "Sam_B" };
const json = (body: object, status = 200) => ({ ok: status < 400, status, json: async () => body });

/** Fake server for the main page. Open requests are in the friends answer too, and must not be listed. */
function mockApi(friends: object[] = [FAY, SAM], friendsStatus = 200) {
  vi.stubGlobal("fetch", async (url: string) => {
    if (url.endsWith("/api/friends")) {
      return json({ friends, incoming: [{ id: "u-ina", username: "ina" }], outgoing: [{ id: "u-oli", username: "oli" }], asOf: "t" }, friendsStatus);
    }
    if (url.includes("/api/users/search")) return json({ users: [{ id: "u-ben", username: "ben", isFriend: false }] });
    if (url.includes("/api/menus/schedule")) return json({ date: "2026-11-16", meals: ["Lunch", "Dinner"], defaultMeal: "Lunch" });
    if (url.includes("/api/menus/")) return json({ Thorne: [], Moulton: [] });
    if (url.includes("/streak")) return json({ current: 4, longest: 6, ratedToday: true });
    if (url.includes("/api/comments/")) return json({ comments: [] });
    if (url.includes("/api/ratings/user")) return json({ userRating: null });
    if (url.endsWith("/all")) return json({ ratings: [] });
    return json({ avgRating: "4.2", totalRatings: 37 });
  });
}
const goTo = (address: string) => window.history.replaceState({}, "", address);
/** Opens the People tab and returns its "Your friends" part. */
async function openFriends() {
  goTo("/dashboard?tab=people");
  render(<DiningHallMenu />);
  return within(await screen.findByRole("region", { name: /^Your friends/ }));
}

beforeEach(() => localStorage.setItem("authToken", "t"));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  localStorage.clear();
  goTo("/");
});

describe("Your friends", () => {
  it("lists every friend in the server's order; each one leads to their profile", async () => {
    mockApi();
    const section = await openFriends();
    await section.findByText("fay");
    const links = section.getAllByRole("link");
    expect(links.map((a) => a.getAttribute("href"))).toEqual(["/people/u-fay", "/people/u-sam"]);
    expect(links[0]).toHaveTextContent("fay");
    expect(links[1]).toHaveTextContent("Sam_B");
  });

  it("shows names only: no open requests and no Unfriend button", async () => {
    mockApi();
    const section = await openFriends();
    await section.findByText("fay");
    expect(section.queryByText("ina")).not.toBeInTheDocument();
    expect(section.queryByText("oli")).not.toBeInTheDocument();
    expect(section.queryByRole("button")).not.toBeInTheDocument();
  });

  it("stays on screen while you search for someone else", async () => {
    mockApi();
    const section = await openFriends();
    await section.findByText("fay");
    await userEvent.type(screen.getByRole("searchbox", { name: "Search username" }), "ben");
    expect(await screen.findByRole("link", { name: /ben/ })).toHaveAttribute("href", "/people/u-ben");
    expect(section.getByText("fay")).toBeInTheDocument();
  });

  it("says so when you have none yet", async () => {
    mockApi([]);
    expect(await (await openFriends()).findByText("No friends yet")).toBeInTheDocument();
  });

  it("says so when the list can't be loaded, and the search still works", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    mockApi([], 500);
    expect(await (await openFriends()).findByText("Couldn't load your friends list.")).toBeInTheDocument();
    await userEvent.type(screen.getByRole("searchbox", { name: "Search username" }), "ben");
    expect(await screen.findByRole("link", { name: /ben/ })).toBeInTheDocument();
  });
});

describe("the account menu's 'Friends' link", () => {
  // The link only changes the address when the main page is already open, so the page must follow the address.
  it("opens the People tab when the main page is already open, also a second time", async () => {
    mockApi();
    goTo("/dashboard");
    const { rerender } = render(<DiningHallMenu />);
    await screen.findByRole("heading", { level: 1, name: "Thorne Lunch" });
    for (let i = 0; i < 2; i++) {
      goTo("/dashboard?tab=people");
      rerender(<DiningHallMenu />);
      expect(await screen.findByRole("heading", { level: 1, name: "Find people" })).toBeInTheDocument();
      await userEvent.click(screen.getByRole("tab", { name: "Menu" }));
      rerender(<DiningHallMenu />);
      expect(await screen.findByRole("heading", { level: 1, name: "Thorne Lunch" })).toBeInTheDocument();
    }
  });
});
