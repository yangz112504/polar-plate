import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import AllRatings from "@/components/ratings/AllRatings";

/** Mocks the all-ratings endpoint: Thorne answers with two ratings, Moulton with a spread of five (for the breakdown), anything else fails with a 500. */
function mockApi() {
  const fn = vi.fn(async (url: string) =>
    url.includes("/Moulton/") && url.includes("/Dinner/")
      ? {
          ok: true,
          status: 200,
          json: async () => ({
            ratings: [5, 4.5, 4, 3, 5].map((rating, i) => ({ _id: `m${i}`, rating, user: { username: `u${i}` } })),
          }),
        }
      : url.includes("/Thorne/")
      ? {
          ok: true,
          status: 200,
          json: async () => ({
            ratings: [
              { _id: "1", rating: 3, user: { username: "ann" }, isMine: true },
              { _id: "2", rating: 4.5, user: { username: "bo" }, isMine: false },
            ],
          }),
        }
      : { ok: false, status: 500, json: async () => ({ message: "boom" }) },
  );
  vi.stubGlobal("fetch", fn);
  return fn;
}

beforeEach(() => localStorage.setItem("authToken", "t"));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  localStorage.clear();
});

describe("AllRatings", () => {
  it("lists each user's score, highest first", async () => {
    mockApi();
    render(<AllRatings hall="Thorne" meal="Lunch" refreshKey={0} />);
    const names = (await screen.findAllByRole("listitem")).map((li) => li.textContent);
    expect(names[0]).toContain("bo");
    expect(names[0]).toContain("4.5");
    expect(names[0]).not.toContain("/ 5"); // the number follows the stars now (style A1), no "/ 5"
    expect(names[1]).toContain("ann");
  });

  it("does not keep showing the previous hall's ratings when the next request fails", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    mockApi();
    const { rerender } = render(<AllRatings hall="Thorne" meal="Lunch" refreshKey={0} />);
    await screen.findByText("bo");
    rerender(<AllRatings hall="Moulton" meal="Lunch" refreshKey={0} />);
    expect(await screen.findByText("Couldn't load the ratings list.")).toBeInTheDocument();
    // Not "nobody rated this", in words or as a chart full of zeros (from /code-review).
    expect(screen.queryByText("No ratings yet.")).not.toBeInTheDocument();
    expect(screen.queryAllByTestId("breakdown-row")).toHaveLength(0);
    expect(screen.queryByText("bo")).not.toBeInTheDocument();
  });

  // From /code-review: the refresh after submitting used to wipe the list when it failed.
  it("keeps the list when only a refresh of the same meal fails", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    mockApi();
    const { rerender } = render(<AllRatings hall="Thorne" meal="Lunch" refreshKey={0} />);
    await screen.findByText("bo");
    const failing = vi.fn(async () => ({ ok: false, status: 500, json: async () => ({ message: "boom" }) }));
    vi.stubGlobal("fetch", failing);
    rerender(<AllRatings hall="Thorne" meal="Lunch" refreshKey={1} />);
    await waitFor(() => expect(console.error).toHaveBeenCalled());
    expect(failing).toHaveBeenCalledTimes(1);
    expect(screen.getByText("bo")).toBeInTheDocument();
    expect(screen.queryByText("No ratings yet.")).not.toBeInTheDocument();
  });

  it("puts the meal name in the URL encoded", async () => {
    const fetchFn = mockApi();
    render(<AllRatings hall="Thorne" meal="Late Night" refreshKey={0} />);
    await screen.findAllByRole("listitem");
    expect(String(fetchFn.mock.calls[0][0])).toMatch(/\/api\/ratings\/Thorne\/Late%20Night\/all$/);
  });

  // The breakdown answers "is this meal loved or split?" at a glance. A half-star score counts toward the
  // star it rounds up to (4.5 -> 5), so the five counts always add up to the number of ratings.
  it("shows how many ratings each star score got, 5 down to 1", async () => {
    mockApi();
    render(<AllRatings hall="Moulton" meal="Dinner" refreshKey={0} />);
    const rows = await screen.findAllByTestId("breakdown-row");
    expect(rows.map((r) => r.textContent)).toEqual(["5★3", "4★1", "3★1", "2★0", "1★0"]);
  });

  // Step 6.5 (SystemDesign.md #35): the breakdown always stays up, all zeros, with "No ratings yet." under it.
  it("keeps an all-zero breakdown when nobody has rated yet", async () => {
    vi.stubGlobal("fetch", async () => ({ ok: true, status: 200, json: async () => ({ ratings: [] }) }));
    render(<AllRatings hall="Nowhere" meal="Lunch" refreshKey={0} />);
    await screen.findByText("No ratings yet.");
    const rows = screen.getAllByTestId("breakdown-row");
    expect(rows.map((r) => r.textContent)).toEqual(["5★0", "4★0", "3★0", "2★0", "1★0"]);
    for (const bar of screen.getAllByTestId("breakdown-bar")) expect(bar.style.width).toBe("0%");
  });

  it("lays the names out in two columns on wide screens", async () => {
    mockApi();
    render(<AllRatings hall="Thorne" meal="Lunch" refreshKey={0} />);
    const list = (await screen.findAllByRole("listitem"))[0].parentElement!;
    expect(list).toHaveClass("lg:grid-cols-2");
  });

  // Style A1 (owner's pick): a card per rating with a letter avatar, the name, then stars + the number.
  it("draws each rating as a card: letter avatar, name, five stars and the number", async () => {
    mockApi();
    render(<AllRatings hall="Thorne" meal="Lunch" refreshKey={0} />);
    const [bo] = await screen.findAllByRole("listitem");
    expect(within(bo).getByTestId("avatar")).toHaveTextContent("B");
    expect(within(bo).getByText("bo")).toBeInTheDocument();
    const stars = within(bo).getByRole("img", { name: "4.5 out of 5 stars" });
    expect(stars.querySelectorAll("svg")).toHaveLength(5);
    expect(within(bo).getByText("4.5")).toBeInTheDocument();
  });

  it("tags only the caller's own rating with 'You'", async () => {
    mockApi();
    render(<AllRatings hall="Thorne" meal="Lunch" refreshKey={0} />);
    const [bo, ann] = await screen.findAllByRole("listitem");
    expect(within(ann).getByText("You")).toBeInTheDocument();
    expect(within(bo).queryByText("You")).not.toBeInTheDocument();
  });
});
