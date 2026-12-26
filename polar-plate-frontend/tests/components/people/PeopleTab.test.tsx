import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DiningHallMenu from "@/components/menu/DiningHallMenu";

// Step 12, slice 4: a People tab beside Menu and Campus stats, to find new people. Tested through the main
// page, because hiding the hall and meal tabs is part of it.
vi.mock("react-toastify", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

type Found = { id: string; username: string; isFriend: boolean };
const person = (username: string, isFriend = false): Found => ({ id: `u-${username}`, username, isFriend });
const json = (body: object, status = 200) => ({ ok: status < 400, status, json: async () => body });

/**
 * Fake server for the main page. `search` answers GET /api/users/search for a query.
 * @returns The search URLs that were requested.
 */
function mockApi(search: (q: string) => unknown = () => json({ users: [] })) {
  const searches: string[] = [];
  vi.stubGlobal("fetch", async (url: string) => {
    if (url.includes("/api/users/search")) {
      searches.push(url);
      return search(new URL(url, "http://x").searchParams.get("q") ?? "");
    }
    if (url.endsWith("/api/friends")) return json({ friends: [], incoming: [], outgoing: [], asOf: "t" });
    if (url.includes("/api/menus/schedule")) return json({ date: "2026-11-16", meals: ["Lunch", "Dinner"], defaultMeal: "Lunch" });
    if (url.includes("/api/menus/")) return json({ Thorne: [], Moulton: [] });
    if (url.includes("/streak")) return json({ current: 4, longest: 6, ratedToday: true });
    if (url.includes("/api/comments/")) return json({ comments: [] });
    if (url.includes("/api/ratings/user")) return json({ userRating: null });
    if (url.endsWith("/all")) return json({ ratings: [] });
    return json({ avgRating: "4.2", totalRatings: 37 });
  });
  return searches;
}
const pageTab = (name: string) => within(screen.getByRole("tablist", { name: "Dashboard" })).getByRole("tab", { name });
/** Renders the main page, opens the People tab and returns its search box. */
async function openPeople() {
  render(<DiningHallMenu />);
  await screen.findByRole("tablist", { name: "Dashboard" });
  await userEvent.click(pageTab("People"));
  return screen.getByRole("searchbox", { name: "Search username" });
}
const results = async () => within(await screen.findByRole("list", { name: "Search results" })).getAllByRole("listitem");
/** Longer than the 200 ms pause a search waits for. */
const pause = () => act(() => new Promise((r) => setTimeout(r, 300)));

beforeEach(() => localStorage.setItem("authToken", "t"));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  localStorage.clear();
  window.history.replaceState({}, "", "/");
});

describe("People tab: the page", () => {
  it("is the third tab; it shows 'Find people' and hides the hall and meal tabs, the menu and your rating", async () => {
    mockApi();
    await openPeople();
    const tabs = within(screen.getByRole("tablist", { name: "Dashboard" })).getAllByRole("tab");
    expect(tabs.map((t) => t.textContent)).toEqual(["Menu", "Campus stats", "People"]);
    expect(pageTab("People")).toHaveAttribute("aria-selected", "true");
    expect(screen.getByRole("heading", { level: 1, name: "Find people" })).toBeInTheDocument();
    expect(screen.queryByRole("tablist", { name: "Dining hall" })).not.toBeInTheDocument();
    expect(screen.queryByRole("tablist", { name: "Meal" })).not.toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Menu sections" })).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /submit rating/i })).not.toBeInTheDocument();
  });

  it("going back to Menu keeps the hall and meal that were picked", async () => {
    mockApi();
    render(<DiningHallMenu />);
    await screen.findByRole("heading", { level: 1, name: "Thorne Lunch" });
    await userEvent.click(screen.getByRole("tab", { name: "Moulton" }));
    await userEvent.click(screen.getByRole("tab", { name: "Dinner" }));
    await userEvent.click(pageTab("People"));
    await userEvent.click(pageTab("Menu"));
    expect(await screen.findByRole("heading", { level: 1, name: "Moulton Dinner" })).toBeInTheDocument();
  });

  // Where "No friends yet" in your own friends pop-up points to.
  it("opens straight on People at /dashboard?tab=people, and on Menu for an unknown tab", async () => {
    mockApi();
    window.history.replaceState({}, "", "/dashboard?tab=people");
    render(<DiningHallMenu />);
    expect(await screen.findByRole("heading", { level: 1, name: "Find people" })).toBeInTheDocument();
    cleanup();
    window.history.replaceState({}, "", "/dashboard?tab=nonsense");
    render(<DiningHallMenu />);
    expect(await screen.findByRole("heading", { level: 1, name: "Thorne Lunch" })).toBeInTheDocument();
  });

  // Without this, Back from a profile found here would land on the Menu tab.
  it("keeps the open tab in the address, so coming Back from a profile reopens it", async () => {
    mockApi();
    window.history.replaceState({}, "", "/dashboard");
    const pagesBefore = window.history.length;
    await openPeople();
    expect(window.location.pathname + window.location.search).toBe("/dashboard?tab=people");
    cleanup(); // leaving for a profile unmounts the page; Back renders it again at the same address
    render(<DiningHallMenu />);
    expect(await screen.findByRole("heading", { level: 1, name: "Find people" })).toBeInTheDocument();
    await userEvent.click(pageTab("Campus stats"));
    expect(window.location.search).toBe("?tab=stats");
    await userEvent.click(pageTab("Menu"));
    expect(window.location.search).toBe("");
    expect(window.history.length).toBe(pagesBefore); // switching tabs adds no steps to the Back button
  });
});

describe("People tab: searching", () => {
  it("searches once after typing pauses; each result links to that profile, in the server's order", async () => {
    const searches = mockApi(() => json({ users: [person("benny", true), person("ben")] }));
    await userEvent.type(await openPeople(), "ben");
    const rows = await results();
    expect(within(rows[0]).getByRole("link", { name: /benny/ })).toHaveAttribute("href", "/people/u-benny");
    expect(within(rows[1]).getByRole("link", { name: /ben/ })).toHaveAttribute("href", "/people/u-ben");
    expect(searches).toHaveLength(1);
    expect(searches[0]).toMatch(/q=ben$/);
  });

  it("tags friends only, and has no Add or Unfriend buttons: that happens on the profile", async () => {
    mockApi(() => json({ users: [person("benny", true), person("ben")] }));
    await userEvent.type(await openPeople(), "ben");
    const rows = await results();
    expect(within(rows[0]).getByText("Friend")).toBeInTheDocument();
    expect(within(rows[1]).queryByText("Friend")).not.toBeInTheDocument();
    rows.forEach((row) => expect(within(row).queryByRole("button")).not.toBeInTheDocument());
  });

  it("does not search for one letter, and says what is needed", async () => {
    const searches = mockApi();
    const box = await openPeople();
    expect(screen.getByRole("status")).toHaveTextContent("Type at least 2 letters.");
    await userEvent.type(box, "b");
    await pause();
    expect(searches).toEqual([]);
  });

  // From /code-review: older accounts may have names that today's rule forbids.
  it("finds older usernames with other characters, up to 30 long", async () => {
    const searches = mockApi(() => json({ users: [person("john.smith")] }));
    const box = await openPeople();
    await userEvent.type(box, "john.s");
    expect(await screen.findByRole("link", { name: /john\.smith/ })).toBeInTheDocument();
    expect(new URL(searches[0], "http://x").searchParams.get("scope")).toBe("people");
    expect(box).toHaveAttribute("maxlength", "30");
  });

  it("says when nobody matches, and forgets it when the box is cleared", async () => {
    mockApi();
    const box = await openPeople();
    await userEvent.type(box, "zzz");
    expect(await screen.findByText("No one found.")).toBeInTheDocument();
    await userEvent.clear(box);
    await waitFor(() => expect(screen.queryByText("No one found.")).not.toBeInTheDocument());
  });

  it("ignores a slow answer for text that has changed since", async () => {
    let answerFirst: () => void = () => {};
    mockApi((q) =>
      q === "ben" ? new Promise((r) => { answerFirst = () => r(json({ users: [person("ben")] })); }) : json({ users: [person("cat")] }));
    const box = await openPeople();
    await userEvent.type(box, "ben");
    await pause();
    await userEvent.clear(box);
    await userEvent.type(box, "cat");
    expect(await screen.findByRole("link", { name: /cat/ })).toBeInTheDocument();
    await act(async () => answerFirst());
    expect(screen.queryByRole("link", { name: /ben/ })).not.toBeInTheDocument();
  });

  it("shows the server's message when the search fails", async () => {
    mockApi(() => json({ message: "Too many searches. Try again in a minute." }, 429));
    await userEvent.type(await openPeople(), "ben");
    expect(await screen.findByText("Too many searches. Try again in a minute.")).toBeInTheDocument();
  });
});
