import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Comments from "@/components/comments/Comments";
import { useComments, type CommentItem } from "@/lib/useComments";

// Step 10, slice 1: replies inside the comments sheet. Threads start collapsed ("View 2 replies"); there is
// one pinned box, which switches to "Replying to bo" after pressing Reply.

const ANN = { id: "11111111-1111-4111-8111-111111111111", username: "ann" };
const BO = { id: "22222222-2222-4222-8222-222222222222", username: "bo" };
const CY = { id: "33333333-3333-4333-8333-333333333333", username: "cyd" };

/** Builds a comment as the API returns it; `over` replaces any field. */
function comment(over: Partial<CommentItem> = {}): CommentItem {
  return {
    id: "top",
    parentId: null,
    body: "The soup was great",
    createdAt: new Date(Date.now() - 300_000).toISOString(),
    author: BO,
    upvotes: 0,
    downvotes: 0,
    myVote: 0,
    isMine: false,
    replies: [],
    ...over,
  };
}
const r1 = comment({ id: "r1", parentId: "top", body: "Too salty", author: CY });
const r2 = comment({ id: "r2", parentId: "top", body: "I liked it", author: ANN, isMine: true });

type Answer = { status?: number; body: unknown };
/** Mocks fetch: GET answers with `initial`, everything else with `write`'s answer (default: 200 and {}). */
function mockApi(initial: CommentItem[], write?: (url: string, init: RequestInit) => Answer | undefined) {
  const fn = vi.fn(async (url: string, init: RequestInit = {}) => {
    const answer: Answer = !init.method ? { body: { comments: initial } } : (write?.(url, init) ?? { body: {} });
    const status = answer.status ?? 200;
    return { ok: status < 400, status, json: async () => answer.body };
  });
  vi.stubGlobal("fetch", fn);
  return fn;
}
/** The parsed bodies of every POST made. */
const posted = (fn: ReturnType<typeof mockApi>) =>
  fn.mock.calls.filter(([, init]) => init?.method === "POST").map(([, init]) => JSON.parse(String(init?.body)));

/** Renders the real hook and component together, as DiningHallMenu does. */
function Harness() {
  return <Comments thread={useComments("Thorne", "Lunch", "2026-11-12")} />;
}

const item = async (text: string) => (await screen.findByText(text)).closest("li") as HTMLElement;
const button = (name: string | RegExp, within_: HTMLElement = document.body) => within(within_).getByRole("button", { name });
const box = () => screen.getByLabelText("Write a comment");

beforeEach(() => localStorage.setItem("authToken", "t"));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  localStorage.clear();
});

describe("Replies: showing them", () => {
  it("starts collapsed, opens with 'View 2 replies' (oldest first) and hides again", async () => {
    mockApi([comment({ replies: [r1, r2] })]);
    render(<Harness />);
    await screen.findByText("The soup was great");
    expect(screen.queryByText("Too salty")).not.toBeInTheDocument();
    const toggle = button("View 2 replies");
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    await userEvent.click(toggle);
    const first = screen.getByText("Too salty");
    const second = screen.getByText("I liked it");
    expect(first.compareDocumentPosition(second) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    await userEvent.click(button("Hide replies"));
    expect(screen.queryByText("Too salty")).not.toBeInTheDocument();
  });

  it("says 'View 1 reply' for one, and shows no toggle for none", async () => {
    mockApi([comment({ replies: [r1] }), comment({ id: "other", body: "No answers here" })]);
    render(<Harness />);
    expect(button("View 1 reply", await item("The soup was great"))).toBeInTheDocument();
    expect(within(await item("No answers here")).queryByRole("button", { name: /^(view|hide)/i })).not.toBeInTheDocument();
  });
});

describe("Replies: writing one", () => {
  const created = comment({ id: "new", parentId: "top", body: "Same here", author: ANN, isMine: true });

  it("Reply focuses the pinned box and names who you are answering; ✕ goes back to a normal comment", async () => {
    const fn = mockApi([comment()], () => ({ status: 201, body: comment({ id: "n", body: "Plain", author: ANN, isMine: true }) }));
    render(<Harness />);
    await userEvent.click(button("Reply to bo", await item("The soup was great")));
    expect(screen.getByText("Replying to bo")).toBeInTheDocument();
    expect(box()).toHaveFocus();
    expect(box()).toHaveValue("");
    await userEvent.click(button("Cancel reply"));
    expect(screen.queryByText("Replying to bo")).not.toBeInTheDocument();
    await userEvent.type(box(), "Plain");
    await userEvent.click(button("Post"));
    await waitFor(() => expect(posted(fn)).toEqual([{ hall: "Thorne", meal: "Lunch", body: "Plain" }]));
  });

  it("sends parentId, shows the reply opened under its comment, and resets the box", async () => {
    const fn = mockApi([comment({ replies: [r1] })], () => ({ status: 201, body: created }));
    render(<Harness />);
    await userEvent.click(button("Reply to bo", await item("The soup was great")));
    await userEvent.type(box(), "Same here");
    await userEvent.click(button("Post"));
    const top = await item("The soup was great");
    expect(await within(top).findByText("Same here")).toBeInTheDocument();
    expect(within(top).getByText("Too salty")).toBeInTheDocument();
    expect(posted(fn)).toEqual([{ hall: "Thorne", meal: "Lunch", body: "Same here", parentId: "top" }]);
    expect(box()).toHaveValue("");
    expect(screen.queryByText(/replying to/i)).not.toBeInTheDocument();
  });

  it("replying to a reply starts the text with their @name", async () => {
    mockApi([comment({ replies: [r1] })]);
    render(<Harness />);
    await screen.findByText("The soup was great");
    await userEvent.click(button("View 1 reply"));
    await userEvent.click(button("Reply to cyd"));
    expect(screen.getByText("Replying to cyd")).toBeInTheDocument();
    expect(box()).toHaveValue("@cyd ");
  });

  it("pressing Reply keeps text you already typed", async () => {
    mockApi([comment({ replies: [r1] })]);
    render(<Harness />);
    await screen.findByText("The soup was great");
    await userEvent.type(box(), "my draft");
    await userEvent.click(button("View 1 reply"));
    await userEvent.click(button("Reply to cyd"));
    expect(box()).toHaveValue("@cyd my draft");
  });

  it("keeps the draft and the reply target when posting fails", async () => {
    mockApi([comment()], () => ({ status: 404, body: { message: "Comment not found" } }));
    render(<Harness />);
    await userEvent.click(button("Reply to bo", await item("The soup was great")));
    await userEvent.type(box(), "Same here");
    await userEvent.click(button("Post"));
    expect(await screen.findByRole("alert")).toHaveTextContent("Comment not found");
    expect(box()).toHaveValue("Same here");
    expect(screen.getByText("Replying to bo")).toBeInTheDocument();
  });
});

describe("Replies: voting and deleting", () => {
  it("votes on a reply without changing its top comment", async () => {
    const fn = mockApi([comment({ replies: [r1] })], () => ({ body: { upvotes: 1, downvotes: 0, myVote: 1 } }));
    render(<Harness />);
    await screen.findByText("The soup was great");
    await userEvent.click(button("View 1 reply"));
    await userEvent.click(button("Upvote", await item("Too salty")));
    await waitFor(async () => expect(button("Upvote", await item("Too salty"))).toHaveTextContent("1"));
    expect(screen.getAllByRole("button", { name: "Upvote" })[0]).toHaveTextContent("0"); // the top comment's
    expect(fn.mock.calls.some(([url]) => String(url).endsWith("/api/comments/r1/vote"))).toBe(true);
  });

  it("deletes your own reply and keeps the rest of the thread", async () => {
    mockApi([comment({ replies: [r1, r2] })]);
    render(<Harness />);
    await screen.findByText("The soup was great");
    await userEvent.click(button("View 2 replies"));
    await userEvent.click(button("Delete comment", await item("I liked it")));
    await userEvent.click(button("Confirm"));
    await waitFor(() => expect(screen.queryByText("I liked it")).not.toBeInTheDocument());
    expect(screen.getByText("Too salty")).toBeInTheDocument();
    expect(screen.getByText("The soup was great")).toBeInTheDocument();
  });

  it.each([
    [[r1, r2], "Delete this comment and its 2 replies?"],
    [[r1], "Delete this comment and its 1 reply?"],
    [[], "Delete this comment?"],
  ])("the delete prompt warns about replies (%#)", async (replies, text) => {
    mockApi([comment({ isMine: true, author: ANN, replies })]);
    render(<Harness />);
    await userEvent.click(button("Delete comment", await item("The soup was great")));
    expect(screen.getByText(text)).toBeInTheDocument();
  });

  it("deleting the comment you were replying to returns the box to a normal comment", async () => {
    mockApi([comment({ isMine: true, author: ANN })]);
    render(<Harness />);
    await userEvent.click(button("Reply to ann", await item("The soup was great")));
    await userEvent.click(button("Delete comment"));
    await userEvent.click(button("Confirm"));
    await waitFor(() => expect(screen.queryByText("The soup was great")).not.toBeInTheDocument());
    expect(screen.queryByText(/replying to/i)).not.toBeInTheDocument();
  });
});

// From /code-review.
describe("Replies: edge cases", () => {
  it("while a post is being saved the box and Reply are locked, so nothing typed meanwhile gets wiped", async () => {
    let release = () => {};
    const wait = new Promise<void>((r) => (release = r));
    vi.stubGlobal("fetch", async (_url: string, init: RequestInit = {}) => {
      if (init.method) await wait;
      return { ok: true, status: 200, json: async () => (init.method ? comment({ id: "n", body: "First", author: ANN, isMine: true }) : { comments: [comment()] }) };
    });
    render(<Harness />);
    const reply = button("Reply to bo", await item("The soup was great"));
    await userEvent.type(box(), "First");
    await userEvent.click(button("Post"));
    expect(reply).toBeDisabled();
    await userEvent.type(box(), " and more");
    expect(box()).toHaveValue("First");
    release();
    await waitFor(() => expect(box()).toHaveValue(""));
    expect(reply).toBeEnabled();
    await userEvent.type(box(), "Next");
    expect(box()).toHaveValue("Next");
  });

  it("does not prefill an older username that can't be tagged ('@john.smith' would tag john)", async () => {
    mockApi([comment({ replies: [{ ...r1, author: { ...CY, username: "john.smith" } }] })]);
    render(<Harness />);
    await screen.findByText("The soup was great");
    await userEvent.click(button("View 1 reply"));
    await userEvent.click(button("Reply to john.smith"));
    expect(screen.getByText("Replying to john.smith")).toBeInTheDocument();
    expect(box()).toHaveValue("");
  });
});
