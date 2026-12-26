import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DiningHallMenu from "@/components/menu/DiningHallMenu";

// Toasts are not under test here.
vi.mock("react-toastify", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const weekday = { date: "2026-11-16", meals: ["Breakfast", "Lunch", "Dinner"], defaultMeal: "Breakfast" };
const weekend = { date: "2026-11-21", meals: ["Brunch", "Dinner"], defaultMeal: "Brunch" };

/** What GET /api/menus/:meal returns, keyed by meal. */
const menus: Record<string, unknown> = {
  Breakfast: {
    Thorne: [
      { category: "Hot Entrées", items: ["Scrambled eggs", "Turkey sausage"] },
      { category: "Bakery", items: ["Blueberry muffins"] },
    ],
    Moulton: [{ category: "Grill", items: ["Pancakes"] }],
  },
  Lunch: { Thorne: [{ category: "Soups", items: ["Tomato bisque"] }], Moulton: [] },
  Brunch: { Thorne: [{ category: "Brunch Bar", items: ["Waffles"] }], Moulton: [] },
  // The only fixture with a "Main Course": the menu shows just its dishes until "View full menu".
  Dinner: {
    Thorne: [
      { category: "Soup", items: ["Tomato Basil"] },
      { category: "Main Course", items: ["Veggie Burger", "Baked Ziti"] },
      { category: "Desserts", items: ["Apple Crisp"] },
    ],
    Moulton: [],
  },
};

/** What GET /api/stats/dashboard returns (Step 7): nothing rated yet. */
const dashboardStats = {
  date: "2026-11-16",
  weekStart: "2026-11-16",
  meals: ["Breakfast", "Lunch", "Dinner"],
  today: [],
  week: { mostRated: null, lowest: null, highest: null },
  perDay: [],
};

/** Mocks every endpoint the dashboard menu calls; returns the fetch mock so tests can inspect URLs. */
function mockApi(schedule = weekday) {
  const fn = vi.fn(async (url: string) => {
    const ok = (body: unknown) => ({ ok: true, status: 200, json: async () => body });
    if (url.includes("/api/menus/schedule")) return ok(schedule);
    const menu = url.match(/\/api\/menus\/(\w+)$/);
    if (menu) return ok(menus[menu[1]] ?? { Thorne: [], Moulton: [] });
    if (url.includes("/api/stats/dashboard")) return ok(dashboardStats);
    if (url.includes("/api/users/me/streak")) return ok({ current: 4, longest: 6, ratedToday: true });
    if (url.includes("/api/comments/")) return ok({ comments: [] });
    if (url.includes("/api/ratings/user")) return ok({ userRating: null });
    if (url.endsWith("/all")) return ok({ ratings: [] });
    return ok({ avgRating: "4.2", totalRatings: 37 });
  });
  vi.stubGlobal("fetch", fn);
  return fn;
}

beforeEach(() => localStorage.setItem("authToken", "t"));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.useRealTimers();
  localStorage.clear();
  window.history.replaceState({}, "", "/"); // the open tab is kept in the address (Step 12), so don't pass it on
});

/** The scrollable part of the page: only the menu sections live in it. */
const menuRegion = () => screen.getByRole("region", { name: "Menu sections" });

describe("header", () => {
  it("shows the hall name before the meal name, plus the date", async () => {
    mockApi();
    render(<DiningHallMenu />);
    expect(await screen.findByRole("heading", { level: 1, name: "Thorne Breakfast" })).toBeInTheDocument();
    expect(screen.getByText("Monday, November 16")).toBeInTheDocument();
  });

  it("shows the streak in the header (Step 8)", async () => {
    mockApi();
    render(<DiningHallMenu />);
    expect(await screen.findByRole("button", { name: "4-day streak" })).toHaveTextContent("4");
  });

  it("follows the hall tab", async () => {
    mockApi();
    render(<DiningHallMenu />);
    await screen.findByRole("heading", { level: 1, name: "Thorne Breakfast" });
    await userEvent.click(screen.getByRole("tab", { name: "Moulton" }));
    expect(screen.getByRole("heading", { level: 1, name: "Moulton Breakfast" })).toBeInTheDocument();
  });

  it("follows the meal tab and loads that meal's menu", async () => {
    const fetchMock = mockApi();
    render(<DiningHallMenu />);
    await screen.findByRole("heading", { level: 1, name: "Thorne Breakfast" });
    await userEvent.click(screen.getByRole("tab", { name: "Lunch" }));
    expect(await screen.findByRole("heading", { level: 1, name: "Thorne Lunch" })).toBeInTheDocument();
    expect(await within(menuRegion()).findByRole("heading", { name: "Soups" })).toBeInTheDocument();
    expect(fetchMock.mock.calls.some(([u]) => String(u).endsWith("/api/menus/Lunch"))).toBe(true);
  });
});

describe("tabs", () => {
  it("has a hall tab row and a meal tab row, with the hall selected first", async () => {
    mockApi();
    render(<DiningHallMenu />);
    await screen.findByRole("heading", { level: 1 });
    const halls = screen.getByRole("tablist", { name: "Dining hall" });
    expect(within(halls).getAllByRole("tab").map((t) => t.textContent)).toEqual(["Thorne", "Moulton"]);
    expect(within(halls).getByRole("tab", { name: "Thorne" })).toHaveAttribute("aria-selected", "true");
    const meals = screen.getByRole("tablist", { name: "Meal" });
    expect(within(meals).getAllByRole("tab").map((t) => t.textContent)).toEqual(["Breakfast", "Lunch", "Dinner"]);
    expect(within(meals).getByRole("tab", { name: "Breakfast" })).toHaveAttribute("aria-selected", "true");
  });

  it("shows Brunch and Dinner on a weekend, opening on Brunch", async () => {
    mockApi(weekend);
    render(<DiningHallMenu />);
    expect(await screen.findByRole("heading", { level: 1, name: "Thorne Brunch" })).toBeInTheDocument();
    const meals = screen.getByRole("tablist", { name: "Meal" });
    expect(within(meals).getAllByRole("tab").map((t) => t.textContent)).toEqual(["Brunch", "Dinner"]);
  });
});

describe("layout: what scrolls and what stays put", () => {
  it("keeps the menu sections inside the scrolling region", async () => {
    mockApi();
    render(<DiningHallMenu />);
    await screen.findByRole("heading", { level: 1 });
    const region = menuRegion();
    expect(await within(region).findByRole("heading", { name: "Hot Entrées" })).toBeInTheDocument();
    expect(within(region).getByRole("heading", { name: "Bakery" })).toBeInTheDocument();
    expect(within(region).getByText("Scrambled eggs")).toBeInTheDocument();
  });

  it("keeps the title, the tabs and 'Your rating' outside the scrolling region", async () => {
    mockApi();
    render(<DiningHallMenu />);
    const title = await screen.findByRole("heading", { level: 1 });
    const region = menuRegion();
    expect(region).not.toContainElement(title);
    expect(region).not.toContainElement(screen.getByRole("tablist", { name: "Dining hall" }));
    expect(region).not.toContainElement(screen.getByRole("tablist", { name: "Meal" }));
    expect(region).not.toContainElement(screen.getByText("Your rating"));
    expect(region).not.toContainElement(screen.getByRole("button", { name: "Rate 3 stars" }));
  });

  it("says 'No menu found' inside the region when the hall has no menu", async () => {
    mockApi();
    render(<DiningHallMenu />);
    await screen.findByRole("heading", { level: 1 });
    await userEvent.click(screen.getByRole("tab", { name: "Lunch" }));
    await userEvent.click(screen.getByRole("tab", { name: "Moulton" }));
    expect(await within(menuRegion()).findByText("No menu found")).toBeInTheDocument();
  });
});

describe("section outlines while scrolling", () => {
  it("are off at rest", async () => {
    mockApi();
    render(<DiningHallMenu />);
    await screen.findByRole("heading", { level: 1 });
    expect(menuRegion()).toHaveAttribute("data-scrolling", "false");
  });

  it("turn on when the menu scrolls and off again shortly after it stops", async () => {
    mockApi();
    render(<DiningHallMenu />);
    await screen.findByRole("heading", { level: 1 });
    await within(menuRegion()).findByRole("heading", { name: "Bakery" });
    vi.useFakeTimers(); // only from here, so the data loading above used real timers

    fireEvent.scroll(menuRegion());
    expect(menuRegion()).toHaveAttribute("data-scrolling", "true");

    act(() => vi.advanceTimersByTime(500)); // still inside the quiet period
    expect(menuRegion()).toHaveAttribute("data-scrolling", "true");

    fireEvent.scroll(menuRegion()); // scrolling again restarts the countdown
    act(() => vi.advanceTimersByTime(800));
    expect(menuRegion()).toHaveAttribute("data-scrolling", "true");

    act(() => vi.advanceTimersByTime(200)); // 1000 ms after the last scroll
    expect(menuRegion()).toHaveAttribute("data-scrolling", "false");
  });
});

describe("when something fails or the names are unusual", () => {
  it("says the ratings could not be loaded instead of 'No ratings yet'", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const base = mockApi();
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) =>
        /\/api\/ratings\/Thorne\/Breakfast$/.test(url)
          ? { ok: false, status: 500, json: async () => ({ message: "boom" }) }
          : base(url),
      ),
    );
    render(<DiningHallMenu />);
    expect(await screen.findByText("Couldn't load ratings")).toBeInTheDocument();
    expect(screen.queryByText("No ratings yet")).not.toBeInTheDocument();
  });

  it("encodes the meal name in every request URL", async () => {
    const fetchMock = mockApi({ date: "2026-11-16", meals: ["Late Night"], defaultMeal: "Late Night" });
    render(<DiningHallMenu />);
    await screen.findByRole("heading", { level: 1, name: "Thorne Late Night" });
    await waitFor(() => {
      const urls = fetchMock.mock.calls.map(([u]) => String(u));
      expect(urls.some((u) => u.endsWith("/api/menus/Late%20Night"))).toBe(true);
      expect(urls.some((u) => u.endsWith("/api/ratings/Thorne/Late%20Night"))).toBe(true);
      expect(urls.some((u) => u.endsWith("/api/ratings/Thorne/Late%20Night/all"))).toBe(true);
      expect(urls.some((u) => u.includes("/api/ratings/user?hall=Thorne&meal=Late%20Night"))).toBe(true);
    });
  });

  it("shows 'No menu found' instead of crashing when a hall's menu is malformed", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const base = mockApi();
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) =>
        url.endsWith("/api/menus/Breakfast")
          ? { ok: true, status: 200, json: async () => ({ Thorne: "oops", Moulton: [] }) }
          : base(url),
      ),
    );
    render(<DiningHallMenu />);
    expect(await within(await screen.findByRole("region", { name: "Menu sections" })).findByText("No menu found")).toBeInTheDocument();
  });

  it("shows both sections when two stations share a name, without React key warnings", async () => {
    const errorSpy = vi.spyOn(console, "error").mockImplementation(() => {});
    const base = mockApi();
    vi.stubGlobal(
      "fetch",
      vi.fn(async (url: string) =>
        url.endsWith("/api/menus/Breakfast")
          ? {
              ok: true,
              status: 200,
              json: async () => ({
                Thorne: [{ category: "Grill", items: ["Pancakes"] }, { category: "Grill", items: ["Bacon"] }],
                Moulton: [],
              }),
            }
          : base(url),
      ),
    );
    render(<DiningHallMenu />);
    const region = await screen.findByRole("region", { name: "Menu sections" });
    expect(await within(region).findAllByRole("heading", { name: "Grill" })).toHaveLength(2);
    expect(errorSpy.mock.calls.some((c) => String(c[0]).includes("same key"))).toBe(false);
  });
});

describe("All ratings placement (desktop: left column; phone: Menu | Ratings switch)", () => {
  const panel = () => screen.getByTestId("ratings-panel");

  it("keeps All ratings out of the scrolling menu region", async () => {
    mockApi();
    render(<DiningHallMenu />);
    await screen.findByRole("heading", { level: 1 });
    expect(menuRegion()).not.toContainElement(within(panel()).getByRole("heading", { name: "All ratings" }));
    expect(within(menuRegion()).queryByText("All ratings")).not.toBeInTheDocument();
  });

  it("has a Menu / Ratings switch with the vote count, opening on Menu", async () => {
    mockApi();
    render(<DiningHallMenu />);
    await screen.findByRole("heading", { level: 1 });
    const view = screen.getByRole("tablist", { name: "View" });
    // The vote count arrives with the ratings request, a moment after the page itself renders.
    await waitFor(() => expect(within(view).getByRole("tab", { name: "Ratings (37)" })).toBeInTheDocument());
    const tabs = within(view).getAllByRole("tab");
    expect(tabs.map((t) => t.textContent)).toEqual(["Menu", "Ratings (37)"]);
    expect(tabs[0]).toHaveAttribute("aria-selected", "true");
  });

  it("on a phone, shows the menu and hides the ratings until 'Ratings' is picked (and back)", async () => {
    mockApi();
    render(<DiningHallMenu />);
    await screen.findByRole("heading", { level: 1 });
    // max-lg:hidden = hidden below the 1024px breakpoint only; on desktop both are always shown.
    expect(panel()).toHaveClass("max-lg:hidden");
    expect(menuRegion()).not.toHaveClass("max-lg:hidden");

    await userEvent.click(screen.getByRole("tab", { name: /^ratings/i }));
    expect(panel()).not.toHaveClass("max-lg:hidden");
    expect(menuRegion()).toHaveClass("max-lg:hidden");
    expect(screen.getByRole("tab", { name: /^ratings/i })).toHaveAttribute("aria-selected", "true");

    await userEvent.click(within(screen.getByRole("tablist", { name: "View" })).getByRole("tab", { name: "Menu" }));
    expect(panel()).toHaveClass("max-lg:hidden");
    expect(menuRegion()).not.toHaveClass("max-lg:hidden");
  });

  // Regression: `lg:gap-12` also put 48px between every grid ROW (4 rows = 144px), squeezing the ratings
  // panel to almost nothing on a normal laptop window. Only the column gap is wanted.
  it("spaces only the columns on desktop, so the row gaps cannot squeeze the ratings panel", async () => {
    mockApi();
    render(<DiningHallMenu />);
    await screen.findByRole("heading", { level: 1 });
    const grid = menuRegion().parentElement!;
    expect(grid).toHaveClass("lg:gap-x-12");
    expect(grid).not.toHaveClass("lg:gap-12");
  });

  // Regression: the card had a top margin INSIDE the scrolling panel, so the scroll bar started above the
  // card. The spacing must be outside the scroller (margin on the panel) so the bar hugs the card.
  it("puts the spacing outside the scrolling ratings panel, so its scroll bar lines up with the card", async () => {
    mockApi();
    render(<DiningHallMenu />);
    await screen.findByRole("heading", { level: 1 });
    expect(panel()).toHaveClass("mt-4", "overflow-y-auto");
    expect(panel()).not.toHaveClass("pb-6");
    expect(panel()).not.toHaveClass("lg:pb-4");
    const card = within(panel()).getByRole("heading", { name: "All ratings" }).closest("section")!;
    expect(card).not.toHaveClass("mt-4");
  });

  it("never hides the ratings on desktop: the panel has no unconditional 'hidden' class", async () => {
    mockApi();
    render(<DiningHallMenu />);
    await screen.findByRole("heading", { level: 1 });
    expect(panel()).not.toHaveClass("hidden");
    expect(menuRegion()).not.toHaveClass("hidden");
  });

  it("loads the ratings list once, not once per layout", async () => {
    const fetchMock = mockApi();
    render(<DiningHallMenu />);
    await screen.findByRole("heading", { level: 1 });
    await waitFor(() => expect(screen.getByText("No ratings yet.")).toBeInTheDocument());
    expect(fetchMock.mock.calls.filter(([u]) => String(u).endsWith("/all"))).toHaveLength(1);
  });

  // Layout "5E" (ratings first): the left column is wide and holds the title and All ratings; the menu
  // and "Your rating" share the narrower right column.
  it("gives the ratings the wide left column and puts 'Your rating' under the menu on the right", async () => {
    mockApi();
    render(<DiningHallMenu />);
    await screen.findByRole("heading", { level: 1 });
    const grid = menuRegion().parentElement!;
    expect(grid).toHaveClass("lg:grid-cols-[minmax(0,1.35fr)_minmax(0,1fr)]");
    // Explicit row ranges. Regression: `lg:row-span-2` compiles to `grid-row: span 2 / span 2`, which wiped
    // out `row-start-3`, so the browser placed the panel in rows 2-3 and left the bottom of the left column empty.
    // Changed back 2026-12-21 (owner): comments moved into the sheet on desktop too, so the panel again
    // covers rows 3-4 and there is no pinned comment box row.
    expect(panel()).toHaveClass("lg:col-start-1", "lg:row-[3/5]");
    expect(screen.queryByTestId("comment-composer")).not.toBeInTheDocument();
    expect(panel()).not.toHaveClass("lg:row-span-2");
    expect(menuRegion()).toHaveClass("lg:col-start-2", "lg:row-span-3");
    const footer = screen.getByText("Your rating").closest("footer")!;
    expect(footer).toHaveClass("lg:col-start-2");
    expect(panel()).not.toContainElement(screen.getByText("Your rating"));
    expect(menuRegion()).not.toContainElement(screen.getByText("Your rating"));
  });
});

describe("desktop sizing (owner's browser check of layout 5E)", () => {
  // Bug: "Your rating" sat flush against the bottom of the scrolling menu, so the two looked overlapped.
  it("leaves a gap between the menu and 'Your rating'", async () => {
    mockApi();
    render(<DiningHallMenu />);
    await screen.findByRole("heading", { level: 1 });
    expect(screen.getByText("Your rating").closest("footer")).toHaveClass("lg:mt-4");
  });

  // Bug: a 1216px cap left wide screens mostly empty and squeezed All ratings. The page now uses the full
  // width; the header, the meal tabs and the content all drop their caps so their edges still line up.
  it("uses the full window width: no max-width cap on the header, the meal tabs or the content", async () => {
    mockApi();
    render(<DiningHallMenu />);
    await screen.findByRole("heading", { level: 1 });
    const capped = (el: Element) => [...el.classList].some((c) => c.startsWith("max-w-"));
    expect(capped(menuRegion().parentElement!)).toBe(false);
    expect(capped(screen.getByRole("tablist", { name: "Meal" }).parentElement!)).toBe(false);
    expect(capped(screen.getByRole("tablist", { name: "Dining hall" }).parentElement!.parentElement!)).toBe(false);
  });

  // Bug: the All ratings card was only as tall as its rows, so it did not reach the bottom of the page.
  it("stretches the All ratings card to the full height of its panel", async () => {
    mockApi();
    render(<DiningHallMenu />);
    await screen.findByRole("heading", { level: 1 });
    const card = within(screen.getByTestId("ratings-panel")).getByRole("heading", { name: "All ratings" }).closest("section")!;
    expect(card).toHaveClass("min-h-full");
  });
});

describe("main dishes first, full menu on request", () => {
  /** Opens the Dinner tab, the one fixture menu that has a Main Course. */
  async function openDinner() {
    mockApi();
    render(<DiningHallMenu />);
    await screen.findByRole("heading", { level: 1 });
    await userEvent.click(screen.getByRole("tab", { name: "Dinner" }));
  }

  it("shows only the main dishes at first, under 'Today's main dishes'", async () => {
    await openDinner();
    const region = menuRegion();
    expect(await within(region).findByText("Today's main dishes")).toBeInTheDocument();
    expect(within(region).getAllByTestId("main-dish").map((d) => d.textContent)).toEqual(["Veggie Burger", "Baked Ziti"]);
    expect(within(region).queryByText("Tomato Basil")).not.toBeInTheDocument();
    expect(within(region).queryByText("Apple Crisp")).not.toBeInTheDocument();
  });

  it("'View full menu' shows every section, and 'Show main dishes only' goes back", async () => {
    await openDinner();
    await userEvent.click(await screen.findByRole("button", { name: "View full menu" }));
    const region = menuRegion();
    expect(within(region).getByRole("heading", { name: "Soup" })).toBeInTheDocument();
    expect(within(region).getByRole("heading", { name: "Main Course" })).toBeInTheDocument();
    expect(within(region).getByText("Apple Crisp")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Show main dishes only" })).toHaveAttribute("aria-expanded", "true");

    await userEvent.click(screen.getByRole("button", { name: "Show main dishes only" }));
    expect(within(region).queryByText("Apple Crisp")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "View full menu" })).toHaveAttribute("aria-expanded", "false");
  });

  it("shows the full menu with no toggle when the meal has no Main Course", async () => {
    mockApi();
    render(<DiningHallMenu />);
    await screen.findByRole("heading", { level: 1 });
    // Breakfast (the default meal) has "Hot Entrées" and "Bakery" only.
    expect(await within(menuRegion()).findByRole("heading", { name: "Hot Entrées" })).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: "View full menu" })).not.toBeInTheDocument();
    expect(screen.queryByText("Today's main dishes")).not.toBeInTheDocument();
  });

  it("goes back to main dishes only when another meal is picked", async () => {
    await openDinner();
    await userEvent.click(await screen.findByRole("button", { name: "View full menu" }));
    await userEvent.click(screen.getByRole("tab", { name: "Lunch" }));
    await userEvent.click(screen.getByRole("tab", { name: "Dinner" }));
    expect(await within(menuRegion()).findByText("Today's main dishes")).toBeInTheDocument();
    expect(within(menuRegion()).queryByText("Apple Crisp")).not.toBeInTheDocument();
  });
});

// Step 7: a Menu / Campus stats switch in the header. Campus stats covers both halls and every meal, so it replaces
// everything under the header (meal tabs, menu, ratings, your rating) and hides the hall tabs.
describe("Menu / Campus stats switch", () => {
  const pageTabs = () => screen.getByRole("tablist", { name: "Dashboard" });

  it("opens on Menu", async () => {
    mockApi();
    render(<DiningHallMenu />);
    await screen.findByRole("heading", { level: 1 });
    const tabs = within(pageTabs()).getAllByRole("tab");
    expect(tabs.map((t) => t.textContent)).toEqual(["Menu", "Campus stats", "People"]);
    expect(tabs[0]).toHaveAttribute("aria-selected", "true");
  });

  it("Campus stats shows the stats and hides the hall tabs, meal tabs, menu, ratings and your rating", async () => {
    const fetchMock = mockApi();
    render(<DiningHallMenu />);
    await screen.findByRole("heading", { level: 1 });
    await userEvent.click(within(pageTabs()).getByRole("tab", { name: "Campus stats" }));
    expect(await screen.findByRole("region", { name: "Best average" })).toBeInTheDocument();
    expect(fetchMock.mock.calls.some(([url]) => String(url).includes("/api/stats/dashboard"))).toBe(true);
    expect(screen.queryByRole("tablist", { name: "Dining hall" })).not.toBeInTheDocument();
    expect(screen.queryByRole("tablist", { name: "Meal" })).not.toBeInTheDocument();
    expect(screen.queryByRole("region", { name: "Menu sections" })).not.toBeInTheDocument();
    expect(screen.queryByTestId("ratings-panel")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /submit rating/i })).not.toBeInTheDocument();
  });

  it("back to Menu keeps the hall and meal that were picked", async () => {
    mockApi();
    render(<DiningHallMenu />);
    await screen.findByRole("heading", { level: 1, name: "Thorne Breakfast" });
    await userEvent.click(screen.getByRole("tab", { name: "Moulton" }));
    await userEvent.click(screen.getByRole("tab", { name: "Lunch" }));
    await userEvent.click(within(pageTabs()).getByRole("tab", { name: "Campus stats" }));
    await screen.findByRole("region", { name: "Best average" });
    await userEvent.click(within(pageTabs()).getByRole("tab", { name: "Menu" }));
    expect(await screen.findByRole("heading", { level: 1, name: "Moulton Lunch" })).toBeInTheDocument();
  });

  it("asks for fresh stats every time Campus stats is opened (so a new rating shows up)", async () => {
    const fetchMock = mockApi();
    const statsCalls = () => fetchMock.mock.calls.filter(([url]) => String(url).includes("/api/stats/dashboard")).length;
    render(<DiningHallMenu />);
    await screen.findByRole("heading", { level: 1 });
    expect(statsCalls()).toBe(0);
    await userEvent.click(within(pageTabs()).getByRole("tab", { name: "Campus stats" }));
    await screen.findByRole("region", { name: "Best average" });
    await userEvent.click(within(pageTabs()).getByRole("tab", { name: "Menu" }));
    await userEvent.click(within(pageTabs()).getByRole("tab", { name: "Campus stats" }));
    await screen.findByRole("region", { name: "Best average" });
    expect(statsCalls()).toBe(2);
  });
});

// Changed 2026-12-21 (owner): comments use the sheet on every screen size (desktop: a right-side panel),
// so the inline desktop list and the pinned desktop box are gone, along with their tests.
describe("Comments placement (a comment button on the date line opens the sheet, at every size)", () => {
  it("keeps comments out of the ratings panel and the menu", async () => {
    mockApi();
    render(<DiningHallMenu />);
    await screen.findByRole("heading", { level: 1 });
    expect(screen.queryByTestId("comments-inline")).not.toBeInTheDocument();
    expect(within(screen.getByTestId("ratings-panel")).queryByPlaceholderText("Share your thoughts here…")).not.toBeInTheDocument();
    expect(screen.queryByPlaceholderText("Share your thoughts here…")).not.toBeInTheDocument(); // only inside the closed sheet
  });

  it("has one comment button, on the date line, at every size, and loads the comments once", async () => {
    const fetchMock = mockApi();
    render(<DiningHallMenu />);
    await screen.findByRole("heading", { level: 1 });
    const buttons = await screen.findAllByRole("button", { name: /open comments/i });
    expect(buttons).toHaveLength(1);
    expect(buttons[0]).not.toHaveClass("lg:hidden");
    expect(buttons[0].closest("div")?.parentElement).toHaveTextContent(/monday, november 16/i);
    await waitFor(() =>
      expect(fetchMock.mock.calls.filter(([u]) => String(u).endsWith("/api/comments/Thorne/Breakfast"))).toHaveLength(1),
    );
  });

  it("counts replies too on the comment button (Step 10)", async () => {
    const fallback = mockApi();
    const reply = { id: "r", parentId: "c", body: "Agreed", createdAt: "2026-11-16T12:00:00Z", author: { id: "u", username: "bo" }, upvotes: 0, downvotes: 0, myVote: 0, isMine: false, replies: [] };
    const comments = [{ ...reply, id: "c", parentId: null, replies: [reply, { ...reply, id: "r2" }] }];
    vi.stubGlobal("fetch", async (url: string) =>
      url.includes("/api/comments/") ? { ok: true, status: 200, json: async () => ({ comments }) } : fallback(url),
    );
    render(<DiningHallMenu />);
    expect(await screen.findByRole("button", { name: "Open comments (3)" })).toBeInTheDocument();
  });
});

// From /code-review: the refresh after a save used to ask for the hall that was open when Submit was pressed.
describe("switching hall while a rating is being saved", () => {
  it("keeps showing the new hall's average", async () => {
    let finishSave: () => void = () => {};
    const averages: string[] = [];
    const base = mockApi();
    vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
      const ok = (body: unknown) => ({ ok: true, status: 200, json: async () => body });
      if (init?.method === "POST") return new Promise((r) => { finishSave = () => r(ok({ updated: false })); });
      const hall = url.match(/\/api\/ratings\/(Thorne|Moulton)\/Breakfast$/)?.[1];
      if (!hall) return base(url);
      averages.push(hall);
      return ok(hall === "Thorne" ? { avgRating: "4.2", totalRatings: 37 } : { avgRating: "3.1", totalRatings: 12 });
    });
    render(<DiningHallMenu />);
    await screen.findByText("37 ratings");
    await userEvent.click(screen.getByRole("button", { name: "Rate 4 stars" }));
    await userEvent.click(screen.getByRole("button", { name: "Submit Rating" }));
    await userEvent.click(screen.getByRole("tab", { name: "Moulton" }));
    await screen.findByText("12 ratings");
    const before = averages.length;
    await act(async () => finishSave());
    await waitFor(() => expect(averages.length).toBe(before + 1));
    expect(averages.at(-1)).toBe("Moulton");
    expect(screen.getByText("12 ratings")).toBeInTheDocument();
  });
});
