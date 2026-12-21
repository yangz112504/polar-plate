import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import StreakCard from "@/components/profile/StreakCard";

// Step 8.1: the brick streak banner at the top of the History page (mock-up B): the happy bear with
// the number, "🔥 N-day streak", "🏆 Best: M days", and a gold nudge pill.

/** Mocks GET /api/users/me/streak with the given body, or a 500 when body is null. */
function mockStreak(body: unknown) {
  const fn = vi.fn(async () =>
    body === null
      ? { ok: false, status: 500, json: async () => ({ message: "Server error" }) }
      : { ok: true, status: 200, json: async () => body },
  );
  vi.stubGlobal("fetch", fn);
  return fn;
}

beforeEach(() => localStorage.setItem("authToken", "tok123"));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  localStorage.clear();
});

const card = () => screen.findByRole("region", { name: /your streak/i });

describe("StreakCard", () => {
  it("loads the caller's streak from the API", async () => {
    const fetchMock = mockStreak({ current: 5, longest: 9, ratedToday: true });
    render(<StreakCard refreshKey={0} />);
    await card();
    expect((fetchMock.mock.calls[0] as unknown as [string])[0]).toMatch(/\/api\/users\/me\/streak$/);
  });

  it("shows the current streak big, the best streak under it, and the bear with the number", async () => {
    mockStreak({ current: 5, longest: 9, ratedToday: true });
    render(<StreakCard refreshKey={0} />);
    const region = await card();
    expect(within(region).getByText("5-day streak")).toBeInTheDocument();
    expect(within(region).getByText("Best: 9 days")).toBeInTheDocument();
    expect(region.querySelector("svg")).toHaveTextContent("5");
  });

  it("puts the 🔥 and 🏆 emojis next to the texts, hidden from screen readers", async () => {
    mockStreak({ current: 5, longest: 9, ratedToday: true });
    render(<StreakCard refreshKey={0} />);
    const region = await card();
    const fire = within(region).getByText("🔥");
    const trophy = within(region).getByText("🏆");
    expect(fire).toHaveAttribute("aria-hidden", "true");
    expect(trophy).toHaveAttribute("aria-hidden", "true");
  });

  it("shows no nudge when today is already rated", async () => {
    mockStreak({ current: 5, longest: 9, ratedToday: true });
    render(<StreakCard refreshKey={0} />);
    const region = await card();
    expect(within(region).queryByText(/rate today/i)).not.toBeInTheDocument();
    expect(within(region).queryByText(/start a streak/i)).not.toBeInTheDocument();
  });

  it("shows 'Rate today to keep it' when only yesterday keeps the streak alive", async () => {
    mockStreak({ current: 2, longest: 4, ratedToday: false });
    render(<StreakCard refreshKey={0} />);
    expect(within(await card()).getByText("Rate today to keep it")).toBeInTheDocument();
  });

  it("at 0 says 'No streak yet' and invites the user to start one, still showing the best", async () => {
    mockStreak({ current: 0, longest: 3, ratedToday: false });
    render(<StreakCard refreshKey={0} />);
    const region = await card();
    expect(within(region).getByText("No streak yet")).toBeInTheDocument();
    expect(within(region).getByText("Rate a meal to start a streak")).toBeInTheDocument();
    expect(within(region).getByText("Best: 3 days")).toBeInTheDocument();
  });

  it("uses the singular for one day", async () => {
    mockStreak({ current: 1, longest: 1, ratedToday: true });
    render(<StreakCard refreshKey={0} />);
    const region = await card();
    expect(within(region).getByText("1-day streak")).toBeInTheDocument();
    expect(within(region).getByText("Best: 1 day")).toBeInTheDocument();
  });

  it("shows nothing when the request fails", async () => {
    const fetchMock = mockStreak(null);
    const { container } = render(<StreakCard refreshKey={0} />);
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(container).toBeEmptyDOMElement();
  });

  it("fetches again when refreshKey changes (after a rating is deleted on History) and shows the new numbers", async () => {
    mockStreak({ current: 3, longest: 3, ratedToday: true });
    const { rerender } = render(<StreakCard refreshKey={0} />);
    expect(within(await card()).getByText("3-day streak")).toBeInTheDocument();
    const fetchMock = mockStreak({ current: 2, longest: 3, ratedToday: false });
    rerender(<StreakCard refreshKey={1} />);
    await waitFor(async () => expect(within(await card()).getByText("2-day streak")).toBeInTheDocument());
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});
