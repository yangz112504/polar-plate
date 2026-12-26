import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import DashboardStats from "@/components/stats/DashboardStats";

// Step 7 (redesign J): the Campus stats tab. Three weekly receipts (Best average, Lowest average, Most
// rated) with their dishes, then a "Ratings per day" bar chart (Thorne vs Moulton, Mon-Sun), then today's table.
const day = (date: string, thorne: number, moulton: number) => ({
  date,
  counts: [
    { hall: "Thorne", count: thorne },
    { hall: "Moulton", count: moulton },
  ],
});
const stats = {
  date: "2026-11-12",
  weekStart: "2026-11-09",
  meals: ["Breakfast", "Lunch", "Dinner"],
  today: [
    { hall: "Thorne", meal: "Breakfast", average: null, count: 0 },
    { hall: "Thorne", meal: "Lunch", average: "4.50", count: 2 },
    { hall: "Thorne", meal: "Dinner", average: null, count: 0 },
    { hall: "Moulton", meal: "Breakfast", average: "3.00", count: 1 },
    { hall: "Moulton", meal: "Lunch", average: null, count: 0 },
    { hall: "Moulton", meal: "Dinner", average: null, count: 0 },
  ],
  week: {
    highest: {
      hall: "Thorne",
      meal: "Dinner",
      date: "2026-11-10",
      average: "4.75",
      count: 3,
      items: [
        { category: "Main Course", items: ["Braised short ribs", "Garlic mashed potatoes"] },
        { category: "Desserts", items: ["Apple crisp"] },
      ],
    },
    // No saved menu for this meal.
    lowest: { hall: "Thorne", meal: "Lunch", date: "2026-11-11", average: "2.33", count: 6, items: null },
    // Only main dishes: there is nothing more to show, so no "View full menu" button.
    mostRated: {
      hall: "Moulton",
      meal: "Lunch",
      date: "2026-11-12",
      average: "4.50",
      count: 14,
      items: [{ category: "Main Course", items: ["Chicken tikka masala"] }],
    },
  },
  perDay: [
    day("2026-11-09", 18, 12),
    day("2026-11-10", 22, 15),
    day("2026-11-11", 9, 14),
    day("2026-11-12", 14, 11),
    day("2026-11-13", 0, 0),
    day("2026-11-14", 0, 0),
    day("2026-11-15", 0, 0),
  ],
};

/** Mocks fetch so the stats endpoint answers with `body` (any status other than 200 counts as a failure). */
function mockApi(body: unknown = stats, status = 200) {
  const fn = vi.fn(async (_url: string) => ({ ok: status === 200, status, json: async () => body }));
  vi.stubGlobal("fetch", fn);
  return fn;
}

/** Reads a receipt's totals: the value printed right after the "Ratings" or "Average" label. */
function total(receipt: HTMLElement, label: "Ratings" | "Average"): string {
  return within(receipt).getByText(label).nextElementSibling?.textContent ?? "";
}

/** True when `a` comes before `b` in the page. */
const isBefore = (a: Element, b: Element) => Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);

beforeEach(() => localStorage.setItem("authToken", "t"));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe("DashboardStats", () => {
  it("asks the server for the dashboard stats", async () => {
    const fetchMock = mockApi();
    render(<DashboardStats />);
    await screen.findByRole("region", { name: "Best average" });
    expect(String(fetchMock.mock.calls[0][0])).toMatch(/\/api\/stats\/dashboard$/);
  });

  it("shows a loading message until the stats arrive", async () => {
    mockApi();
    render(<DashboardStats />);
    expect(screen.getByText("Loading stats...")).toBeInTheDocument();
    await screen.findByRole("region", { name: "Best average" });
    expect(screen.queryByText("Loading stats...")).not.toBeInTheDocument();
  });

  it("order: the weekly receipts, then the chart, then today's table", async () => {
    mockApi();
    render(<DashboardStats />);
    const best = await screen.findByRole("region", { name: "Best average" });
    const lowest = screen.getByRole("region", { name: "Lowest average" });
    const most = screen.getByRole("region", { name: "Most rated" });
    const chart = screen.getByRole("figure", { name: "Ratings per day" });
    const today = screen.getByRole("table", { name: "Today" });
    expect(isBefore(best, lowest)).toBe(true);
    expect(isBefore(lowest, most)).toBe(true);
    expect(isBefore(most, chart)).toBe(true);
    expect(isBefore(chart, today)).toBe(true);
  });

  it("offers the meal data export, starting on the week before the server's current one (Step 20)", async () => {
    mockApi();
    render(<DashboardStats />);
    expect(await screen.findByRole("button", { name: "Export meal data" })).toBeInTheDocument();
    expect(screen.getByText("Mon, Nov 2 to Sun, Nov 8")).toBeInTheDocument();
  });

  describe("weekly receipts", () => {
    it("Best average: the meal, its day, the ratings count and the average", async () => {
      mockApi();
      render(<DashboardStats />);
      const best = await screen.findByRole("region", { name: "Best average" });
      expect(within(best).getByText("Thorne Dinner")).toBeInTheDocument();
      expect(within(best).getByText("Tue, Nov 10")).toBeInTheDocument();
      expect(total(best, "Ratings")).toBe("3");
      expect(total(best, "Average")).toMatch(/^4\.75/);
    });

    it("lists the main dishes; View full menu shows the rest and Main dishes only hides it again", async () => {
      mockApi();
      render(<DashboardStats />);
      const best = await screen.findByRole("region", { name: "Best average" });
      expect(within(best).getByText("Braised short ribs")).toBeInTheDocument();
      expect(within(best).getByText("Garlic mashed potatoes")).toBeInTheDocument();
      expect(within(best).queryByText("Apple crisp")).not.toBeInTheDocument();

      const button = within(best).getByRole("button", { name: "View full menu" });
      expect(button).toHaveAttribute("aria-expanded", "false");
      await userEvent.click(button);
      expect(within(best).getByText("Desserts")).toBeInTheDocument();
      expect(within(best).getByText("Apple crisp")).toBeInTheDocument();
      expect(button).toHaveAttribute("aria-expanded", "true");
      expect(button).toHaveAccessibleName("Main dishes only");

      await userEvent.click(button);
      expect(within(best).queryByText("Apple crisp")).not.toBeInTheDocument();
    });

    it("opening one receipt's full menu leaves the others closed", async () => {
      // Lowest needs a menu with more than main dishes here, so it has its own button to stay closed.
      const menu = [
        { category: "Main Course", items: ["Tuna melt"] },
        { category: "Desserts", items: ["Lemon bars"] },
      ];
      mockApi({ ...stats, week: { ...stats.week, lowest: { ...stats.week.lowest, items: menu } } });
      render(<DashboardStats />);
      const best = await screen.findByRole("region", { name: "Best average" });
      await userEvent.click(within(best).getByRole("button", { name: "View full menu" }));
      const lowest = screen.getByRole("region", { name: "Lowest average" });
      expect(within(lowest).getByRole("button", { name: "View full menu" })).toHaveAttribute("aria-expanded", "false");
      expect(within(lowest).queryByText("Lemon bars")).not.toBeInTheDocument();
    });

    it("Lowest average without a saved menu says so and has no menu button", async () => {
      mockApi();
      render(<DashboardStats />);
      const lowest = await screen.findByRole("region", { name: "Lowest average" });
      expect(within(lowest).getByText("Thorne Lunch")).toBeInTheDocument();
      expect(within(lowest).getByText("Wed, Nov 11")).toBeInTheDocument();
      expect(within(lowest).getByText("Menu not available.")).toBeInTheDocument();
      expect(within(lowest).queryByRole("button")).not.toBeInTheDocument();
      expect(total(lowest, "Ratings")).toBe("6");
      expect(total(lowest, "Average")).toMatch(/^2\.33/);
    });

    it("Most rated: count and average; no menu button when there are only main dishes", async () => {
      mockApi();
      render(<DashboardStats />);
      const most = await screen.findByRole("region", { name: "Most rated" });
      expect(within(most).getByText("Moulton Lunch")).toBeInTheDocument();
      expect(within(most).getByText("Thu, Nov 12")).toBeInTheDocument();
      expect(within(most).getByText("Chicken tikka masala")).toBeInTheDocument();
      expect(within(most).queryByRole("button")).not.toBeInTheDocument();
      expect(total(most, "Ratings")).toBe("14");
      expect(total(most, "Average")).toMatch(/^4\.50/);
    });

    it("a menu with no main course says so and still offers the full menu", async () => {
      const menu = [{ category: "Grill", items: ["Cheeseburger"] }];
      mockApi({ ...stats, week: { ...stats.week, lowest: { ...stats.week.lowest, items: menu } } });
      render(<DashboardStats />);
      const lowest = await screen.findByRole("region", { name: "Lowest average" });
      expect(within(lowest).getByText("No main dishes listed.")).toBeInTheDocument();
      await userEvent.click(within(lowest).getByRole("button", { name: "View full menu" }));
      expect(within(lowest).getByText("Cheeseburger")).toBeInTheDocument();
    });

    it("an empty stat says why: not enough ratings, or no ratings yet this week", async () => {
      mockApi({ ...stats, week: { mostRated: null, lowest: null, highest: null } });
      render(<DashboardStats />);
      const best = await screen.findByRole("region", { name: "Best average" });
      expect(within(best).getByText("Not enough ratings yet")).toBeInTheDocument();
      expect(within(screen.getByRole("region", { name: "Lowest average" })).getByText("Not enough ratings yet")).toBeInTheDocument();
      expect(within(screen.getByRole("region", { name: "Most rated" })).getByText("No ratings yet this week")).toBeInTheDocument();
    });

    it("explains that best/lowest need at least 3 ratings", async () => {
      mockApi();
      render(<DashboardStats />);
      expect(await screen.findByText(/at least 3 ratings/)).toBeInTheDocument();
    });
  });

  describe("Ratings per day chart", () => {
    // From /code-review: a busiest bar of 9 or 10 gave 0, 2.5, 5, 7.5, 10, but nobody can give half a rating.
    it.each([
      [0, [0, 2, 4, 6]],
      [9, [0, 5, 10]],
      [10, [0, 5, 10]],
      [22, [0, 10, 20, 30]],
      [90, [0, 25, 50, 75, 100]], // 25 is a whole step, so it stays
    ])("with a busiest bar of %i, the axis has only whole numbers", async (busiest, expected) => {
      mockApi({ ...stats, perDay: stats.perDay.map((d, i) => day(d.date, i === 0 ? busiest : 0, 0)) });
      render(<DashboardStats />);
      const chart = await screen.findByRole("figure", { name: "Ratings per day" });
      // The axis numbers are the ones right-aligned against the chart.
      const axis = [...chart.querySelectorAll('svg text[text-anchor="end"]')].map((t) => Number(t.textContent));
      expect(axis).toEqual(expected);
    });

    it("has a legend naming both halls", async () => {
      mockApi();
      render(<DashboardStats />);
      const chart = await screen.findByRole("figure", { name: "Ratings per day" });
      expect(within(chart).getByText("Thorne")).toBeInTheDocument();
      expect(within(chart).getByText("Moulton")).toBeInTheDocument();
    });

    it("has a table of the same numbers for screen readers: one row per day, Mon to Sun", async () => {
      mockApi();
      render(<DashboardStats />);
      const table = await screen.findByRole("table", { name: "Ratings per day" });
      expect(within(table).getAllByRole("columnheader").map((h) => h.textContent)).toEqual(["Day", "Thorne", "Moulton"]);
      const rows = within(table).getAllByRole("row").slice(1); // skip the header row
      expect(rows.map((r) => r.querySelector("th")?.textContent)).toEqual(["Mon", "Tue", "Wed", "Thu (today)", "Fri", "Sat", "Sun"]);
      expect(within(rows[1]).getAllByRole("cell").map((c) => c.textContent)).toEqual(["22", "15"]);
    });

    it("pointing at a bar shows its hall, day and count", async () => {
      mockApi();
      render(<DashboardStats />);
      await screen.findByRole("figure", { name: "Ratings per day" });
      expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
      await userEvent.hover(screen.getByTestId("bar-Thorne-2026-11-10"));
      expect(screen.getByRole("tooltip")).toHaveTextContent("Thorne, Tue Nov 10: 22 ratings");
      await userEvent.unhover(screen.getByTestId("bar-Thorne-2026-11-10"));
      expect(screen.queryByRole("tooltip")).not.toBeInTheDocument();
    });
  });

  it("today: a table with one row per hall and one column per meal", async () => {
    mockApi();
    render(<DashboardStats />);
    const table = await screen.findByRole("table", { name: "Today" });
    expect(within(table).getAllByRole("columnheader").map((h) => h.textContent)).toEqual(["Hall", "Breakfast", "Lunch", "Dinner"]);
    const thorne = within(table).getByRole("row", { name: /Thorne/ });
    expect(within(thorne).getByText("4.50")).toBeInTheDocument();
    expect(within(thorne).getByText("2 ratings")).toBeInTheDocument();
    expect(within(thorne).getAllByText("No ratings")).toHaveLength(2);
    const moulton = within(table).getByRole("row", { name: /Moulton/ });
    expect(within(moulton).getByText("1 rating")).toBeInTheDocument();
  });

  it.each([
    ["the server fails", () => mockApi({ message: "boom" }, 500)],
    ["the response is malformed", () => mockApi({ nope: true })],
    ["the network is down", () => vi.stubGlobal("fetch", vi.fn(async () => Promise.reject(new Error("offline"))))],
  ])("shows an error message when %s", async (_name, setup) => {
    setup();
    render(<DashboardStats />);
    expect(await screen.findByText("Couldn't load stats.")).toBeInTheDocument();
    expect(screen.queryByText("Loading stats...")).not.toBeInTheDocument();
  });
});
