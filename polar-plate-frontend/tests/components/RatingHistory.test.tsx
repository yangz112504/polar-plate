import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import RatingHistory, { PAGE_SIZE } from "@/components/profile/RatingHistory";

vi.mock("react-toastify", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
import { toast } from "react-toastify";

type Menu = { category: string; items: string[] }[] | null;
type Entry = {
  ratingId: string; commentCount: number;
  mealId: string; serviceDate: string; hall: string; mealType: string; items: Menu;
  score: number; ratedAt: string; isFavorite: boolean;
};

const FULL_MENU: Menu = [
  { category: "Soup", items: ["Tomato Soup"] },
  { category: "Main Course", items: ["Burger"] },
  { category: "Desserts", items: ["Cookie"] },
];

/** Builds one history entry; every meal id is unique per (hall, meal type, date). */
function entry(hall: string, mealType: string, date: string, score: number, extra: Partial<Entry> = {}): Entry {
  return {
    ratingId: `r-${hall}-${mealType}-${date}`, commentCount: 0,
    mealId: `${hall}-${mealType}-${date}`, serviceDate: date, hall, mealType, items: FULL_MENU,
    score, ratedAt: `${date}T17:00:00.000Z`, isFavorite: false, ...extra,
  };
}

/**
 * A tiny fake of the backend: holds the entries, answers GET /api/users/me/history (sort, limit, offset;
 * favorites first) and the favorites / delete-rating routes the way the real server does.
 * Tests inspect `calls`.
 */
function fakeServer(initial: Entry[], opts: { failWith?: { status: number; message: string } } = {}) {
  let entries = initial.map((e) => ({ ...e }));
  const calls: { method: string; url: string }[] = [];
  const fn = vi.fn(async (url: string, init: RequestInit = {}) => {
    const method = init.method ?? "GET";
    calls.push({ method, url });
    const respond = (status: number, json: object) => ({ ok: status < 400, status, json: async () => json });
    if (opts.failWith) return respond(opts.failWith.status, { message: opts.failWith.message });
    const u = new URL(url, "http://x");
    if (method === "GET") {
      const sort = u.searchParams.get("sort") ?? "newest";
      const limit = Number(u.searchParams.get("limit") ?? 30);
      const offset = Number(u.searchParams.get("offset") ?? 0);
      const order = (a: Entry, b: Entry) =>
        sort === "highest" ? b.score - a.score
        : sort === "lowest" ? a.score - b.score
        : sort === "oldest" ? a.serviceDate.localeCompare(b.serviceDate)
        : b.serviceDate.localeCompare(a.serviceDate);
      const list = [...entries].sort((a, b) => Number(b.isFavorite) - Number(a.isFavorite) || order(a, b));
      return respond(200, { entries: list.slice(offset, offset + limit), total: list.length });
    }
    const mealId = url.split("/").pop()!;
    const target = entries.find((e) => e.mealId === mealId);
    if (!target) return respond(404, { message: "You have not rated this meal" });
    if (url.includes("/api/ratings/")) {
      entries = entries.filter((e) => e !== target);
      return respond(200, { mealId, deleted: true });
    }
    if (method === "PUT") {
      if (!target.isFavorite && entries.filter((e) => e.isFavorite).length >= 3)
        return respond(409, { message: "You can have up to 3 favorites; remove one first" });
      target.isFavorite = true;
    }
    if (method === "DELETE") target.isFavorite = false;
    return respond(200, { mealId, isFavorite: target.isFavorite });
  });
  vi.stubGlobal("fetch", fn);
  return { calls, setEntries: (e: Entry[]) => (entries = e) };
}

beforeEach(() => localStorage.setItem("authToken", "tok123"));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  localStorage.clear();
});

/** Error toasts stay 4 seconds (the default is shorter) so a message like "remove one first" can be read. */
const ERROR_TOAST = expect.objectContaining({ autoClose: 4000 });

const t = entry("Thorne", "Lunch", "2026-11-12", 4.5);
const m = entry("Moulton", "Dinner", "2026-11-11", 2);
/** Every rating on the page, top to bottom. A region, not one list: ratings are grouped by day, a list per day. */
const rows = () => within(screen.getByRole("region", { name: /rating history/i })).getAllByRole("listitem");
/** The section of one day (or "Favorites"), found by its heading. */
const section = (name: string) => screen.findByRole("region", { name });
/** The group headings on the page, in order. */
const groups = () => screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent);
/** Opens a row's 3-dot menu, e.g. openMenu(user, "Thorne Lunch"). */
const openMenu = async (user: ReturnType<typeof userEvent.setup>, label: string) =>
  user.click(await screen.findByRole("button", { name: new RegExp(`actions for ${label}`, "i") }));

describe("RatingHistory: loading and showing", () => {
  it("asks the server for the first page, sending the saved token", async () => {
    const { calls } = fakeServer([t]);
    render(<RatingHistory />);
    await screen.findByText(/Thorne/);
    expect(calls[0].url).toMatch(new RegExp(`/api/users/me/history\\?.*limit=${PAGE_SIZE}`));
    expect(calls[0].url).toContain("sort=newest");
    expect(calls[0].url).toContain("offset=0");
    expect(fetch).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ headers: expect.objectContaining({ Authorization: "Bearer tok123" }) }));
  });

  it("shows each rating's hall, meal and score, newest first", async () => {
    fakeServer([m, t]);
    render(<RatingHistory />);
    await screen.findAllByRole("listitem");
    expect(rows()[0]).toHaveTextContent("Thorne");
    expect(rows()[0]).toHaveTextContent("Lunch");
    expect(within(rows()[0]).getByLabelText(/rated 4\.5 out of 5/i)).toBeInTheDocument();
    expect(rows()[1]).toHaveTextContent("Moulton");
  });

  it("says so when the user has rated nothing", async () => {
    fakeServer([]);
    render(<RatingHistory />);
    expect(await screen.findByText(/haven't rated any meals yet/i)).toBeInTheDocument();
  });

  it("shows an error message (not a blank page) when loading fails", async () => {
    fakeServer([], { failWith: { status: 500, message: "Internal Server Error" } });
    render(<RatingHistory />);
    expect(await screen.findByRole("alert")).toHaveTextContent(/could not load/i);
  });
});

describe("RatingHistory: the menu preview (main dishes first)", () => {
  it("shows only the main dishes at first", async () => {
    fakeServer([t]);
    render(<RatingHistory />);
    const row = (await screen.findAllByRole("listitem"))[0];
    expect(row).toHaveTextContent("Burger");
    expect(row).not.toHaveTextContent("Tomato Soup");
    expect(row).not.toHaveTextContent("Cookie");
  });

  it("'View full menu' in the 3-dot menu shows every category, and the same item goes back", async () => {
    fakeServer([t]);
    const user = userEvent.setup();
    render(<RatingHistory />);
    await openMenu(user, "Thorne Lunch");
    await user.click(screen.getByRole("button", { name: /view full menu/i }));
    expect(rows()[0]).toHaveTextContent("Tomato Soup");
    expect(rows()[0]).toHaveTextContent("Cookie");
    await openMenu(user, "Thorne Lunch");
    await user.click(screen.getByRole("button", { name: /show main dishes only/i }));
    expect(rows()[0]).not.toHaveTextContent("Cookie");
  });

  it("expanding one row leaves the others alone", async () => {
    fakeServer([t, m]);
    const user = userEvent.setup();
    render(<RatingHistory />);
    await openMenu(user, "Thorne Lunch");
    await user.click(screen.getByRole("button", { name: /view full menu/i }));
    expect(rows()[1]).not.toHaveTextContent("Cookie");
  });

  it("says when there is no main course, and when the menu was never stored", async () => {
    fakeServer([
      entry("Thorne", "Lunch", "2026-11-12", 3, { items: [{ category: "Soup", items: ["Chowder"] }] }),
      entry("Moulton", "Dinner", "2026-11-11", 3, { items: null }),
    ]);
    render(<RatingHistory />);
    await screen.findAllByRole("listitem");
    expect(rows()[0]).toHaveTextContent(/no main dishes listed/i);
    expect(rows()[1]).toHaveTextContent(/menu not available/i);
  });
});

describe("RatingHistory: favorite tile (pin badge + brick outline)", () => {
  it("marks a favorite with a pin badge and a brick outline on the tile itself", async () => {
    fakeServer([{ ...t, isFavorite: true }, m]);
    render(<RatingHistory />);
    await screen.findAllByRole("listitem");
    expect(within(rows()[0]).getByRole("img", { name: "Favorite" })).toBeInTheDocument();
    expect(rows()[0]).toHaveClass("border-brick");
    expect(rows()[1]).not.toHaveClass("border-brick");
    // The star inside the badge is yellow so it stands out against the brick circle.
    expect(within(rows()[0]).getByRole("img", { name: "Favorite" })).toHaveClass("text-gold");
    expect(within(rows()[1]).queryByRole("img", { name: "Favorite" })).not.toBeInTheDocument();
  });
});

describe("RatingHistory: dishes as menu-card lines and chips", () => {
  const twoMains = entry("Thorne", "Lunch", "2026-11-12", 4, {
    items: [
      { category: "Soup", items: ["Tomato Soup"] },
      { category: "Main Course", items: ["Burger", "Veggie Burger"] },
      { category: "Desserts", items: ["Cookie"] },
    ],
  });
  const dishLines = () => screen.getAllByTestId("main-dish").map((n) => n.textContent);
  const chips = () => screen.queryAllByTestId("dish-chip").map((n) => n.textContent);

  it("shows each main dish on its own line (not one comma-separated string)", async () => {
    fakeServer([twoMains]);
    render(<RatingHistory />);
    await screen.findAllByRole("listitem");
    expect(dishLines()).toEqual(["Burger", "Veggie Burger"]);
    expect(rows()[0]).not.toHaveTextContent("Burger, Veggie Burger");
    expect(chips()).toEqual([]); // no chips until the full menu is opened
  });

  it("the full menu keeps the main dish lines and adds the other categories as labelled chips", async () => {
    fakeServer([twoMains]);
    const user = userEvent.setup();
    render(<RatingHistory />);
    await openMenu(user, "Thorne Lunch");
    await user.click(screen.getByRole("button", { name: /view full menu/i }));
    expect(dishLines()).toEqual(["Burger", "Veggie Burger"]);
    expect(chips()).toEqual(["Tomato Soup", "Cookie"]);
    expect(within(rows()[0]).getByText("Soup")).toBeInTheDocument();
    expect(within(rows()[0]).getByText("Desserts")).toBeInTheDocument();
    expect(within(rows()[0]).queryByText("Main Course")).not.toBeInTheDocument(); // already shown as the lines
  });

  it("with no Main Course, the full menu shows every category as chips", async () => {
    fakeServer([entry("Thorne", "Lunch", "2026-11-12", 3, { items: [{ category: "Soup", items: ["Chowder", "Bisque"] }] })]);
    const user = userEvent.setup();
    render(<RatingHistory />);
    await openMenu(user, "Thorne Lunch");
    await user.click(screen.getByRole("button", { name: /view full menu/i }));
    expect(chips()).toEqual(["Chowder", "Bisque"]);
    expect(screen.queryAllByTestId("main-dish")).toEqual([]);
  });
});

// Asked for by the owner 2026-12-24: the day as a heading above its meals. Reverses "favorites in the one list, no
// heading" (SystemDesign.md #34): without a heading of their own, pinned meals would seem to belong to a day.
describe("RatingHistory: grouped by day", () => {
  const dinner = entry("Thorne", "Dinner", "2026-12-24", 4.5, { ratedAt: "2026-12-24T23:00:00.000Z" });
  const lunch = entry("Thorne", "Lunch", "2026-12-24", 3, { ratedAt: "2026-12-24T17:00:00.000Z" });
  const older = entry("Moulton", "Dinner", "2026-12-23", 5);
  const pinned = entry("Moulton", "Lunch", "2026-12-24", 2, { isFavorite: true });
  const sortBy = async (option: string) => userEvent.selectOptions(await screen.findByLabelText("Sort by"), option);

  it("puts each day once above its meals, newest day first, and leaves the date off those cards", async () => {
    fakeServer([dinner, lunch, older]);
    render(<RatingHistory />);
    const day = within(await section("December 24, 2026"));
    expect(day.getAllByRole("listitem")).toHaveLength(2);
    expect(day.getAllByRole("listitem")[0]).toHaveTextContent("Thorne Dinner"); // the server's order
    expect(day.getAllByRole("listitem")[1]).toHaveTextContent("Thorne Lunch");
    expect(groups()).toEqual(["December 24, 2026", "December 23, 2026"]);
    expect(screen.queryByText("Dec 24, 2026")).not.toBeInTheDocument();
  });

  it("keeps the days when sorted by Oldest, oldest day first", async () => {
    fakeServer([dinner, lunch, older]);
    render(<RatingHistory />);
    await sortBy("Oldest");
    await waitFor(() => expect(groups()).toEqual(["December 23, 2026", "December 24, 2026"]));
  });

  it("shows favorites first under their own heading, with the date on the card, and not again under their day", async () => {
    fakeServer([dinner, pinned]);
    render(<RatingHistory />);
    const favorites = within(await section("Favorites"));
    expect(favorites.getByText("Moulton Lunch")).toBeInTheDocument();
    expect(favorites.getByText("Dec 24, 2026")).toBeInTheDocument();
    expect(groups()).toEqual(["Favorites", "December 24, 2026"]);
    expect(rows()).toHaveLength(2);
  });

  it.each(["Highest rated", "Lowest rated"])("'%s' has no days: one list, with the date on every card", async (option) => {
    fakeServer([dinner, lunch, older]);
    render(<RatingHistory />);
    await section("December 24, 2026");
    await sortBy(option);
    await waitFor(() => expect(screen.queryByRole("heading", { level: 2 })).not.toBeInTheDocument());
    expect(screen.getAllByText("Dec 24, 2026")).toHaveLength(2);
    expect(screen.getByText("Dec 23, 2026")).toBeInTheDocument();
  });

  it("when sorted by rating with favorites, the rest gets the heading 'Other ratings'", async () => {
    fakeServer([dinner, older, pinned]);
    render(<RatingHistory />);
    await sortBy("Highest rated");
    await waitFor(() => expect(groups()).toEqual(["Favorites", "Other ratings"]));
    expect(within(await section("Other ratings")).getAllByRole("listitem")).toHaveLength(2);
  });

  // Otherwise ratings sorted by score would flash up under days, in a jumbled order, until the answer arrives.
  it("keeps the current layout until the newly sorted ratings have arrived", async () => {
    fakeServer([dinner, lunch, older]);
    render(<RatingHistory />);
    await section("December 24, 2026");
    const server = fetch;
    let release = () => {};
    const gate = new Promise<void>((r) => (release = r));
    vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
      await gate;
      return server(url, init);
    });
    await sortBy("Highest rated");
    expect(groups()).toEqual(["December 24, 2026", "December 23, 2026"]);
    release();
    await waitFor(() => expect(screen.queryByRole("heading", { level: 2 })).not.toBeInTheDocument());
  });

  // jsdom computes no colors, so the look is checked by its classes.
  it("a date that stays on a card is dark and bold, not small gray text", async () => {
    fakeServer([pinned]);
    render(<RatingHistory />);
    const date = await screen.findByText("Dec 24, 2026");
    expect(date).toHaveClass("text-base", "font-semibold", "text-ink");
  });
});

// Step 12, slice 7. jsdom computes no layout or colors, so the look is checked by its classes.
describe("RatingHistory: the score badge and the 3-dot button", () => {
  it("shows the score in a solid brick badge with a large star and number", async () => {
    fakeServer([t]);
    render(<RatingHistory />);
    const badge = await screen.findByLabelText("Rated 4.5 out of 5");
    expect(badge).toHaveTextContent("★ 4.5");
    expect(badge).toHaveClass("bg-brick", "text-cream", "text-lg");
  });

  it("draws the three dots as an icon on a tan circle of at least 44px", async () => {
    fakeServer([t]);
    render(<RatingHistory />);
    const button = await screen.findByRole("button", { name: /actions for thorne lunch/i });
    expect(button).toHaveClass("min-h-11", "min-w-11", "rounded-full", "bg-panel");
    expect(button.querySelector("svg")).toHaveAttribute("aria-hidden", "true");
  });
});

describe("RatingHistory: 3-dot menu, favorites (pin)", () => {
  it("the 3-dot button is labelled per meal and reports whether it is open", async () => {
    fakeServer([t]);
    const user = userEvent.setup();
    render(<RatingHistory />);
    const button = await screen.findByRole("button", { name: /actions for thorne lunch/i });
    expect(button).toHaveAttribute("aria-expanded", "false");
    await user.click(button);
    expect(button).toHaveAttribute("aria-expanded", "true");
    await user.keyboard("{Escape}");
    expect(button).toHaveAttribute("aria-expanded", "false");
  });

  it("'Pin to favorites' sends PUT and marks the row as a favorite", async () => {
    const { calls } = fakeServer([t]);
    const user = userEvent.setup();
    render(<RatingHistory />);
    await openMenu(user, "Thorne Lunch");
    await user.click(screen.getByRole("button", { name: /pin to favorites/i }));
    expect(calls.some((c) => c.method === "PUT" && c.url.endsWith(`/api/favorites/${t.mealId}`))).toBe(true);
    await waitFor(() => expect(within(rows()[0]).getByRole("img", { name: "Favorite" })).toBeInTheDocument());
    await openMenu(user, "Thorne Lunch");
    expect(screen.getByRole("button", { name: /remove from favorites/i })).toBeInTheDocument();
  });

  it("'Remove from favorites' sends DELETE", async () => {
    const { calls } = fakeServer([{ ...t, isFavorite: true }]);
    const user = userEvent.setup();
    render(<RatingHistory />);
    await openMenu(user, "Thorne Lunch");
    await user.click(screen.getByRole("button", { name: /remove from favorites/i }));
    expect(calls.some((c) => c.method === "DELETE" && c.url.endsWith(`/api/favorites/${t.mealId}`))).toBe(true);
    await section("November 12, 2026"); // it moves from "Favorites" to its day first
    await openMenu(user, "Thorne Lunch");
    expect(await screen.findByRole("button", { name: /pin to favorites/i })).toBeInTheDocument();
  });

  it("favorites are listed first on page 1", async () => {
    fakeServer([t, { ...m, isFavorite: true }]);
    render(<RatingHistory />);
    await screen.findAllByRole("listitem");
    expect(rows()[0]).toHaveTextContent("Moulton"); // older, but a favorite
    expect(within(rows()[0]).getByRole("img", { name: "Favorite" })).toBeInTheDocument();
  });

  it("shows the server's message when a 4th favorite is refused, and changes nothing", async () => {
    const three = ["01", "02", "03"].map((d) => entry("Thorne", "Lunch", `2026-10-${d}`, 3, { isFavorite: true }));
    fakeServer([...three, entry("Moulton", "Dinner", "2026-10-04", 3)]);
    const user = userEvent.setup();
    render(<RatingHistory />);
    await openMenu(user, "Moulton Dinner");
    await user.click(screen.getByRole("button", { name: /pin to favorites/i }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("You can have up to 3 favorites; remove one first", ERROR_TOAST));
    expect(within(rows().find((r) => r.textContent?.includes("Moulton"))!).queryByRole("img", { name: "Favorite" })).not.toBeInTheDocument();
  });
});

describe("RatingHistory: delete rating", () => {
  it("asks first; Cancel sends nothing", async () => {
    const { calls } = fakeServer([t]);
    const user = userEvent.setup();
    render(<RatingHistory />);
    await openMenu(user, "Thorne Lunch");
    await user.click(screen.getByRole("button", { name: /delete rating/i }));
    expect(screen.getByRole("group", { name: /confirm delete rating/i })).toBeInTheDocument();
    await user.click(screen.getByRole("button", { name: "Cancel" }));
    expect(calls.some((c) => c.method === "DELETE")).toBe(false);
    expect(rows()).toHaveLength(1);
  });

  it("Confirm sends DELETE /api/ratings/:mealId and the row disappears", async () => {
    const { calls } = fakeServer([t, m]);
    const user = userEvent.setup();
    render(<RatingHistory />);
    await openMenu(user, "Thorne Lunch");
    await user.click(screen.getByRole("button", { name: /delete rating/i }));
    await user.click(screen.getByRole("button", { name: "Confirm" }));
    expect(calls.some((c) => c.method === "DELETE" && c.url.endsWith(`/api/ratings/${t.mealId}`))).toBe(true);
    await waitFor(() => expect(rows()).toHaveLength(1));
    expect(rows()[0]).toHaveTextContent("Moulton");
  });

  it("shows an error toast if the delete fails", async () => {
    const fake = fakeServer([t]);
    const user = userEvent.setup();
    render(<RatingHistory />);
    await openMenu(user, "Thorne Lunch");
    await user.click(screen.getByRole("button", { name: /delete rating/i }));
    fake.setEntries([]); // the server no longer has it: 404 "You have not rated this meal"
    await user.click(screen.getByRole("button", { name: "Confirm" }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("You have not rated this meal", ERROR_TOAST));
  });
});

// Step 8.1: the History page refreshes its streak card when a rating is deleted, so RatingHistory
// reports successful deletes (and only those) through onRatingDeleted.
describe("RatingHistory: onRatingDeleted", () => {
  it("is called once after a rating is deleted", async () => {
    fakeServer([t, m]);
    const onRatingDeleted = vi.fn();
    const user = userEvent.setup();
    render(<RatingHistory onRatingDeleted={onRatingDeleted} />);
    await openMenu(user, "Thorne Lunch");
    await user.click(screen.getByRole("button", { name: /delete rating/i }));
    await user.click(screen.getByRole("button", { name: "Confirm" }));
    await waitFor(() => expect(onRatingDeleted).toHaveBeenCalledTimes(1));
  });

  it("is not called when the delete fails", async () => {
    const fake = fakeServer([t]);
    const onRatingDeleted = vi.fn();
    const user = userEvent.setup();
    render(<RatingHistory onRatingDeleted={onRatingDeleted} />);
    await openMenu(user, "Thorne Lunch");
    await user.click(screen.getByRole("button", { name: /delete rating/i }));
    fake.setEntries([]);
    await user.click(screen.getByRole("button", { name: "Confirm" }));
    await waitFor(() => expect(toast.error).toHaveBeenCalled());
    expect(onRatingDeleted).not.toHaveBeenCalled();
  });

  it("is not called when a favorite is pinned (only deletes change the streak)", async () => {
    const { calls } = fakeServer([t]);
    const onRatingDeleted = vi.fn();
    const user = userEvent.setup();
    render(<RatingHistory onRatingDeleted={onRatingDeleted} />);
    await openMenu(user, "Thorne Lunch");
    await user.click(screen.getByRole("button", { name: /pin to favorites/i }));
    await waitFor(() => expect(calls.some((c) => c.method === "PUT")).toBe(true));
    expect(onRatingDeleted).not.toHaveBeenCalled();
  });
});

// Code review fix: one shared "busy" id meant the first request to finish re-enabled every row, and its
// cleanup closed any delete prompt, even one on another row.
describe("RatingHistory: several rows changing at once", () => {
  /** Makes the fake server hold the next request whose URL ends with `suffix` until `release()` is called. */
  function holdRequest(suffix: string) {
    const real = globalThis.fetch as unknown as (url: string, init?: RequestInit) => Promise<unknown>;
    let release!: () => void;
    const gate = new Promise<void>((r) => (release = r));
    let held = false;
    vi.stubGlobal("fetch", vi.fn(async (url: string, init?: RequestInit) => {
      if (!held && (init?.method ?? "GET") !== "GET" && url.endsWith(suffix)) {
        held = true;
        await gate;
      }
      return real(url, init);
    }));
    return { release };
  }

  it("keeps a slow row busy when another row's request finishes first", async () => {
    fakeServer([t, m]);
    const slow = holdRequest(`/api/favorites/${t.mealId}`);
    const user = userEvent.setup();
    render(<RatingHistory />);
    await openMenu(user, "Thorne Lunch");
    await user.click(screen.getByRole("button", { name: /pin to favorites/i }));
    await openMenu(user, "Moulton Dinner");
    await user.click(screen.getByRole("button", { name: /pin to favorites/i }));
    // Moulton is done (its star shows) while Thorne's request is still out.
    await waitFor(() => expect(screen.getAllByRole("img", { name: "Favorite" })).toHaveLength(1));
    expect(screen.getByRole("button", { name: /actions for thorne lunch/i })).toBeDisabled();
    expect(screen.getByRole("button", { name: /actions for moulton dinner/i })).toBeEnabled();

    slow.release();
    await waitFor(() => expect(screen.getByRole("button", { name: /actions for thorne lunch/i })).toBeEnabled());
  });

  it("leaves a delete prompt open when a different row's request finishes", async () => {
    fakeServer([t, m]);
    const user = userEvent.setup();
    render(<RatingHistory />);
    await openMenu(user, "Thorne Lunch");
    await user.click(screen.getByRole("button", { name: /delete rating/i }));
    expect(screen.getByRole("group", { name: /confirm delete rating/i })).toBeInTheDocument();

    await openMenu(user, "Moulton Dinner");
    await user.click(screen.getByRole("button", { name: /pin to favorites/i }));
    await waitFor(() => expect(screen.getAllByRole("img", { name: "Favorite" })).toHaveLength(1));
    expect(screen.getByRole("group", { name: /confirm delete rating/i })).toBeInTheDocument();
  });
});

describe("RatingHistory: sorting and paging", () => {
  it("re-asks the server when the sort changes and goes back to page 1", async () => {
    const { calls } = fakeServer([t, m]);
    const user = userEvent.setup();
    render(<RatingHistory />);
    await screen.findAllByRole("listitem");
    await user.selectOptions(screen.getByLabelText(/sort by/i), "lowest");
    await waitFor(() => expect(rows()[0]).toHaveTextContent("Moulton")); // lowest score first
    expect(calls.at(-1)!.url).toContain("sort=lowest");
    expect(calls.at(-1)!.url).toContain("offset=0");
  });

  it("offers Newest, Oldest, Highest rated and Lowest rated", async () => {
    fakeServer([t]);
    render(<RatingHistory />);
    await screen.findAllByRole("listitem");
    const options = within(screen.getByLabelText(/sort by/i)).getAllByRole("option").map((o) => o.textContent);
    expect(options).toEqual(["Newest", "Oldest", "Highest rated", "Lowest rated"]);
  });

  it("sorting by Oldest asks the server for sort=oldest and shows the oldest meal first", async () => {
    const { calls } = fakeServer([t, m]); // t is Nov 12, m is Nov 11
    const user = userEvent.setup();
    render(<RatingHistory />);
    await screen.findAllByRole("listitem");
    await user.selectOptions(screen.getByLabelText(/sort by/i), "oldest");
    await waitFor(() => expect(rows()[0]).toHaveTextContent("Moulton"));
    expect(calls.at(-1)!.url).toContain("sort=oldest");
    expect(calls.at(-1)!.url).toContain("offset=0");
  });

  it("offers Next/Previous only when there is more than one page, and moves by one page", async () => {
    const many = Array.from({ length: PAGE_SIZE + 1 }, (_, i) =>
      entry("Thorne", "Lunch", `2026-10-${String(i + 1).padStart(2, "0")}`, 3));
    const { calls } = fakeServer(many);
    const user = userEvent.setup();
    render(<RatingHistory />);
    await screen.findAllByRole("listitem");
    expect(screen.getByText(/page 1 of 2/i)).toBeInTheDocument();
    expect(screen.getByRole("button", { name: /previous/i })).toBeDisabled();
    expect(rows()).toHaveLength(PAGE_SIZE);

    await user.click(screen.getByRole("button", { name: /next/i }));
    await waitFor(() => expect(screen.getByText(/page 2 of 2/i)).toBeInTheDocument());
    expect(calls.at(-1)!.url).toContain(`offset=${PAGE_SIZE}`);
    expect(rows()).toHaveLength(1);
    expect(screen.getByRole("button", { name: /next/i })).toBeDisabled();
  });

  // From /code-review: page 1 used to stay on screen labeled "Page 2", with no error.
  it("a page that fails to load shows an error instead of the old rows, and can be tried again", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const many = Array.from({ length: PAGE_SIZE + 1 }, (_, i) =>
      entry("Thorne", "Lunch", `2026-10-${String(i + 1).padStart(2, "0")}`, 3));
    fakeServer(many);
    const working = fetch;
    const user = userEvent.setup();
    render(<RatingHistory />);
    await screen.findAllByRole("listitem");
    vi.stubGlobal("fetch", async () => { throw new Error("offline"); });
    await user.click(screen.getByRole("button", { name: /next/i }));
    expect(await screen.findByRole("alert")).toHaveTextContent(/could not load/i);
    expect(screen.queryAllByRole("listitem")).toHaveLength(0);
    vi.stubGlobal("fetch", working);
    await user.click(screen.getByRole("button", { name: "Try again" }));
    await waitFor(() => expect(rows()).toHaveLength(1));
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("a sort that fails to load shows the error too, and picking the old sort brings the rows back", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    fakeServer([t, m]);
    const working = fetch;
    const user = userEvent.setup();
    render(<RatingHistory />);
    await screen.findAllByRole("listitem");
    vi.stubGlobal("fetch", async () => { throw new Error("offline"); });
    await user.selectOptions(screen.getByLabelText(/sort by/i), "highest");
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(screen.queryAllByRole("listitem")).toHaveLength(0);
    vi.stubGlobal("fetch", working);
    await user.selectOptions(screen.getByLabelText(/sort by/i), "newest");
    await waitFor(() => expect(screen.queryByRole("alert")).not.toBeInTheDocument());
    expect(rows()).toHaveLength(2);
  });

  it("hides the page controls when everything fits on one page", async () => {
    fakeServer([t]);
    render(<RatingHistory />);
    await screen.findAllByRole("listitem");
    expect(screen.queryByRole("button", { name: /next/i })).not.toBeInTheDocument();
  });
});
