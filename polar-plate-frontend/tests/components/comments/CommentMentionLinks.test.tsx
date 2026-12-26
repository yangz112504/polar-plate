import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Comments from "@/components/comments/Comments";
import { useComments } from "@/lib/useComments";

// Step 14, item 6: a tag in a campus comment links to that person's profile, like in the comments on a rating. The
// server says who is really tagged (`mentions`); an @ with any other name is plain text.
const comment = (id: string, body: string, over = {}) => ({
  id, parentId: null as string | null, body, createdAt: new Date().toISOString(), author: { id: "u-ann", username: "ann" },
  upvotes: 0, downvotes: 0, myVote: 0, isMine: false, replies: [] as object[], mentions: [] as object[], ...over,
});
const BOB = { id: "u-bob", username: "bob" };
const CAT = { id: "u-cat", username: "cat" };

/** Fake server: `comments` for the list, `created` as the answer to a post. */
function mockApi(comments: object[], created?: object) {
  vi.stubGlobal("fetch", async (_url: string, init: RequestInit = {}) => ({
    ok: true, status: 200, json: async () => (init.method === "POST" ? created : { comments }),
  }));
}
/** Renders the real hook and component together, as DiningHallMenu does. */
function Harness() {
  return <Comments thread={useComments("Thorne", "Lunch", "2026-11-12")} />;
}

beforeEach(() => localStorage.setItem("authToken", "t"));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe("tags in campus comments", () => {
  it("link to the person's profile, in replies too", async () => {
    mockApi([comment("c1", "hey @bob, soup!", { mentions: [BOB], replies: [comment("r1", "@cat look", { parentId: "c1", mentions: [CAT] })] })]);
    render(<Harness />);
    expect(await screen.findByRole("link", { name: "@bob" })).toHaveAttribute("href", "/people/u-bob");
    await userEvent.click(screen.getByRole("button", { name: "View 1 reply" }));
    expect(screen.getByRole("link", { name: "@cat" })).toHaveAttribute("href", "/people/u-cat");
  });

  it("are plain text when nobody has that name, and the text stays complete", async () => {
    mockApi([comment("c1", "@bob and @nobody", { mentions: [BOB] })]);
    render(<Harness />);
    const link = await screen.findByRole("link", { name: "@bob" });
    expect(link.closest("p")).toHaveTextContent("@bob and @nobody");
    expect(screen.queryByRole("link", { name: /nobody/ })).not.toBeInTheDocument();
  });

  it("link right after posting, without loading again", async () => {
    mockApi([], comment("new", "@bob hi", { mentions: [BOB], isMine: true }));
    render(<Harness />);
    await userEvent.type(await screen.findByLabelText("Write a comment"), "hi");
    await userEvent.click(screen.getByRole("button", { name: "Post" }));
    expect(await screen.findByRole("link", { name: "@bob" })).toHaveAttribute("href", "/people/u-bob");
  });
});
