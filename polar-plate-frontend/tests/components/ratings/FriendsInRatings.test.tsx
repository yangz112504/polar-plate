import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import AllRatings from "@/components/ratings/AllRatings";
import Comments from "@/components/comments/Comments";
import { useComments } from "@/lib/useComments";

// Step 11, slice 4: friends first in today's ratings, and names that open profiles.

/** One row of GET /api/ratings/:hall/:meal/all. */
const row = (username: string, rating: number, over: object = {}) => ({
  _id: `r-${username}`, rating, user: { id: `u-${username}`, username }, isMine: false, isFriend: false, ...over,
});
/** Answers every request with `body`. */
const mockApi = (body: object) => vi.stubGlobal("fetch", async () => ({ ok: true, status: 200, json: async () => body }));

beforeEach(() => localStorage.setItem("authToken", "t"));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe("AllRatings with friends", () => {
  const show = async (ratings: object[]) => {
    mockApi({ ratings });
    render(<AllRatings hall="Thorne" meal="Lunch" refreshKey={0} />);
    return screen.findAllByRole("listitem");
  };

  it("lists friends first, then everyone else (you included), each group highest first", async () => {
    const items = await show([
      row("sam", 5), row("fay", 2, { isFriend: true }), row("ann", 4, { isMine: true }), row("gil", 4.5, { isFriend: true }), row("bob", 1),
    ]);
    expect(items.map((li) => within(li).getByRole("link").textContent)).toEqual(["gil", "fay", "sam", "ann", "bob"]);
  });

  it("tags friends in words, and nobody else", async () => {
    const [fay, sam, ann] = await show([row("sam", 5), row("fay", 2, { isFriend: true }), row("ann", 4, { isMine: true })]);
    expect(within(fay).getByText("Friend")).toBeInTheDocument();
    expect(within(sam).queryByText("Friend")).not.toBeInTheDocument();
    expect(within(ann).queryByText("Friend")).not.toBeInTheDocument();
    expect(within(ann).getByText("You")).toBeInTheDocument();
  });

  it("the star breakdown counts everyone the same", async () => {
    await show([row("sam", 5), row("fay", 2, { isFriend: true })]);
    expect(screen.getAllByTestId("breakdown-row").map((r) => r.textContent)).toEqual(["5★1", "4★0", "3★0", "2★1", "1★0"]);
  });

  it("each name opens that person's profile", async () => {
    await show([row("sam", 5)]);
    expect(screen.getByRole("link", { name: "sam" })).toHaveAttribute("href", "/people/u-sam");
  });
});

describe("Comments", () => {
  /** The real hook and component together, like the comments sheet. */
  function Harness() {
    return <Comments thread={useComments("Thorne", "Lunch", "2026-11-12")} />;
  }

  it("the author's name opens their profile, on comments and on replies", async () => {
    const base = { body: "Great soup", createdAt: new Date().toISOString(), upvotes: 0, downvotes: 0, myVote: 0, isMine: false };
    const reply = { ...base, id: "c2", parentId: "c1", body: "Agreed", author: { id: "u-cat", username: "cat" }, replies: [] };
    mockApi({ comments: [{ ...base, id: "c1", parentId: null, author: { id: "u-bo", username: "bo" }, replies: [reply] }] });
    render(<Harness />);
    expect(await screen.findByRole("link", { name: "bo" })).toHaveAttribute("href", "/people/u-bo");
    await userEvent.click(screen.getByRole("button", { name: "View 1 reply" })); // replies start collapsed
    expect(screen.getByRole("link", { name: "cat" })).toHaveAttribute("href", "/people/u-cat");
  });
});
