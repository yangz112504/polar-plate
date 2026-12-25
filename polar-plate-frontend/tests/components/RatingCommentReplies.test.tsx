import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import PublicProfile from "@/components/profile/PublicProfile";

// Step 14, slice 4: replies and @tags in the comments under a rating, seen by fay on ann's profile. Only people
// who can read the thread can be tagged; the server sends that list with the comments (SystemDesign.md #46).
vi.mock("react-toastify", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

type Comment = {
  id: string; parentId: string | null; body: string; createdAt: string; author: { id: string; username: string };
  isMine: boolean; canDelete: boolean; replies: Comment[];
};
const ANN = { id: "u-ann", username: "ann" };
const FAY = { id: "u-fay", username: "fay" };
const GUS = { id: "u-gus", username: "gus" };
const PEOPLE = [{ ...ANN, isMe: false }, { ...FAY, isMe: true }, { ...GUS, isMe: false }, { id: "u-gwen", username: "gwen", isMe: false }];

const comment = (id: string, author: typeof ANN, over: Partial<Comment> = {}): Comment => ({
  id, parentId: null, body: `body ${id}`, createdAt: new Date().toISOString(), author, isMine: author === FAY, canDelete: author === FAY, replies: [], ...over,
});
/** gus's comment with two replies: ann's, then fay's own. */
const withReplies = () => comment("top", GUS, { replies: [comment("r1", ANN, { parentId: "top" }), comment("r2", FAY, { parentId: "top" })] });

/** Fake server for one rating. `failPost` makes posting fail with that message. Returns the requests about comments and searches. */
function fakeServer(comments: Comment[], failPost?: string) {
  const calls: { method: string; path: string; body?: { body: string; parentId?: string } }[] = [];
  const total = comments.reduce((n, c) => n + 1 + c.replies.length, 0);
  vi.stubGlobal("fetch", async (url: string, init: RequestInit = {}) => {
    const method = init.method ?? "GET";
    const path = new URL(url, "http://x").pathname.replace(/^.*(?=\/api\/)/, "");
    const body = init.body ? JSON.parse(String(init.body)) : undefined;
    if (/rating-comments|search/.test(path)) calls.push({ method, path, body });
    const answer = (json: object, status = 200) => ({ ok: status < 400, status, json: async () => json });
    if (path.endsWith("/profile")) {
      return answer({ user: { ...ANN, bio: null }, friendCount: 3, ratingCount: 1, relation: "friends", streak: null });
    }
    if (path.endsWith("/history")) {
      return answer({
        entries: [{
          ratingId: "r-1", mealId: "m-1", serviceDate: "2026-11-12", hall: "Thorne", mealType: "Lunch", items: null,
          score: 4, ratedAt: "2026-11-12T17:00:00.000Z", isFavorite: false, commentCount: total,
        }],
        total: 1,
      });
    }
    if (method === "POST") {
      if (failPost) return answer({ message: failPost }, 429);
      // Like the server: a reply to a reply goes under the top comment.
      const top = body.parentId ? (comments.find((c) => c.id === body.parentId || c.replies.some((r) => r.id === body.parentId))?.id ?? null) : null;
      return answer(comment("new", FAY, { body: body.body, parentId: top }), 201);
    }
    if (method === "DELETE") return answer({ id: path.split("/").pop(), deleted: true });
    return answer({ comments, people: PEOPLE });
  });
  return calls;
}

/** Renders ann's profile, opens the thread, and waits for the box. */
async function open() {
  render(<PublicProfile userId="u-ann" />);
  await userEvent.click(await screen.findByRole("button", { name: /^Comments \(\d+\)$/ }));
  await screen.findByRole("textbox", { name: "Write a comment" });
}
const box = () => screen.getByRole("textbox", { name: "Write a comment" }) as HTMLTextAreaElement;
const replyTo = (name: string) => userEvent.click(screen.getByRole("button", { name: `Reply to ${name}` }));
const press = (name: string) => userEvent.click(screen.getByRole("button", { name }));
const replies = () => within(screen.getByRole("list", { name: "Replies to gus" })).getAllByRole("listitem").map((li) => li.textContent);
const options = () => screen.queryAllByRole("option").map((o) => o.textContent);
/** Long enough for a pause plus an answer; used to show that something did NOT happen. */
const settle = () => new Promise((r) => setTimeout(r, 300));

beforeEach(() => localStorage.setItem("authToken", "t"));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  localStorage.clear();
});

describe("rating comments: replies", () => {
  it("are behind 'View 2 replies', oldest first, and count in the number on the button", async () => {
    fakeServer([withReplies()]);
    await open();
    expect(screen.getByRole("button", { name: "Comments (3)" })).toBeInTheDocument();
    expect(screen.queryByText("body r1")).not.toBeInTheDocument();
    await press("View 2 replies");
    expect(replies()).toEqual([expect.stringContaining("body r1"), expect.stringContaining("body r2")]);
    await press("Hide replies");
    expect(screen.queryByText("body r1")).not.toBeInTheDocument();
  });

  it("Reply focuses the box and names who you are answering; the ✕ goes back to a normal comment", async () => {
    const calls = fakeServer([comment("top", GUS)]);
    await open();
    await replyTo("gus");
    expect(screen.getByText("Replying to gus")).toBeInTheDocument();
    expect(box()).toHaveFocus();
    await press("Cancel reply");
    expect(screen.queryByText("Replying to gus")).not.toBeInTheDocument();
    await userEvent.type(box(), "Hello");
    await press("Post");
    await waitFor(() => expect(calls.at(-1)?.method).toBe("POST"));
    expect(calls.at(-1)?.body?.parentId).toBeUndefined();
  });

  it("posting a reply shows it opened under its comment, raises the number and resets the box", async () => {
    const calls = fakeServer([comment("top", GUS)]);
    await open();
    await replyTo("gus");
    await userEvent.type(box(), "Same here");
    await press("Post");
    await waitFor(() => expect(replies()).toEqual([expect.stringContaining("Same here")]));
    expect(calls.at(-1)?.body).toEqual({ ratingId: "r-1", body: "Same here", parentId: "top" });
    expect(screen.getByRole("button", { name: "Comments (2)" })).toBeInTheDocument();
    expect(box()).toHaveValue("");
    expect(screen.queryByText("Replying to gus")).not.toBeInTheDocument();
  });

  it("answering a reply starts with that person's @name and lands under the same comment", async () => {
    const calls = fakeServer([withReplies()]);
    await open();
    await press("View 2 replies");
    await replyTo("ann");
    expect(box()).toHaveValue("@ann ");
    await userEvent.type(box(), "thanks");
    await press("Post");
    await waitFor(() => expect(replies()).toHaveLength(3));
    expect(calls.at(-1)?.body).toMatchObject({ body: "@ann thanks", parentId: "r1" });
  });

  it("when posting fails, the text and the person you are answering stay", async () => {
    fakeServer([comment("top", GUS)], "Slow down");
    await open();
    await replyTo("gus");
    await userEvent.type(box(), "Same here");
    await press("Post");
    expect(await screen.findByRole("alert")).toHaveTextContent("Slow down");
    expect(box()).toHaveValue("Same here");
    expect(screen.getByText("Replying to gus")).toBeInTheDocument();
  });

  it("deleting a comment warns about its replies, and the number drops by all of them", async () => {
    fakeServer([{ ...withReplies(), canDelete: true }, comment("other", ANN)]);
    await open();
    expect(screen.getByRole("button", { name: "Comments (4)" })).toBeInTheDocument();
    await press("Delete comment");
    expect(screen.getByRole("group", { name: "Confirm comment delete" })).toHaveTextContent("Delete this comment and its 2 replies?");
    await press("Confirm");
    expect(await screen.findByRole("button", { name: "Comments (1)" })).toBeInTheDocument();
    expect(screen.queryByText("body top")).not.toBeInTheDocument();
  });

  it("deleting a reply keeps the comment and the other reply", async () => {
    fakeServer([withReplies()]);
    await open();
    await press("View 2 replies");
    await press("Delete comment"); // only fay's own reply offers it
    await press("Confirm");
    await waitFor(() => expect(replies()).toEqual([expect.stringContaining("body r1")]));
    expect(screen.getByRole("button", { name: "Comments (2)" })).toBeInTheDocument();
  });
});

describe("rating comments: @tags", () => {
  it("@ and 2 letters suggests only people who can read the thread, without searching the whole campus", async () => {
    const calls = fakeServer([]);
    await open();
    await userEvent.type(box(), "hey @gu");
    expect(await screen.findByRole("listbox", { name: "People to tag" })).toBeInTheDocument();
    expect(options()).toEqual([expect.stringContaining("gus")]); // gwen doesn't fit, nobody else is offered
    await settle();
    expect(calls.some((c) => c.path.includes("search"))).toBe(false);
  });

  it("picking one writes the name; you are not offered yourself, nor someone outside the thread", async () => {
    fakeServer([]);
    await open();
    await userEvent.type(box(), "@gw");
    await screen.findByRole("listbox");
    await userEvent.keyboard("{Enter}");
    expect(box()).toHaveValue("@gwen ");
    for (const nobody of ["@fa", "@sa"]) {
      await userEvent.clear(box());
      await userEvent.type(box(), nobody);
      await settle();
      expect(options()).toEqual([]);
    }
  });

  it("only real tags are bold: people of this thread (you too), not other names", async () => {
    fakeServer([comment("a", ANN, { body: "@gus and @fay but not @sam" })]);
    await open();
    expect(screen.getByText("@gus")).toHaveClass("font-semibold");
    expect(screen.getByText("@fay")).toHaveClass("font-semibold");
    expect(screen.queryByText("@sam")).not.toBeInTheDocument(); // part of the normal text, not an element of its own
  });

  it("a tag links to that person's profile, in replies too; other names are not links", async () => {
    const reply = comment("r1", GUS, { parentId: "a", body: "thanks @ann!" });
    fakeServer([comment("a", ANN, { body: "@gus and @fay but not @sam", replies: [reply] })]);
    await open();
    expect(screen.getByRole("link", { name: "@gus" })).toHaveAttribute("href", "/people/u-gus");
    expect(screen.getByRole("link", { name: "@fay" })).toHaveAttribute("href", "/people/u-fay");
    expect(screen.queryByRole("link", { name: /@sam/ })).not.toBeInTheDocument();
    await press("View 1 reply");
    expect(screen.getByRole("link", { name: "@ann" })).toHaveAttribute("href", "/people/u-ann");
  });
});
