import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Comments from "@/components/comments/Comments";
import { avatarColors } from "@/lib/avatar";
import { useComments } from "@/lib/useComments";

/** A comment as the API returns it. */
type ApiComment = {
  id: string;
  body: string;
  createdAt: string;
  author: { id: string; username: string };
  upvotes: number;
  downvotes: number;
  myVote: -1 | 0 | 1;
  isMine: boolean;
};

const minutesAgo = (m: number) => new Date(Date.now() - m * 60_000).toISOString();
const ANN_ID = "11111111-1111-4111-8111-111111111111";
const BO_ID = "22222222-2222-4222-8222-222222222222";

/** Builds a comment; `over` replaces any field. */
function comment(over: Partial<ApiComment> = {}): ApiComment {
  return {
    id: "c1",
    body: "The soup was great",
    createdAt: minutesAgo(5),
    author: { id: BO_ID, username: "bo" },
    upvotes: 3,
    downvotes: 1,
    myVote: 0,
    isMine: false,
    ...over,
  };
}

type Reply = { status?: number; body: unknown };
/**
 * Mocks fetch. GET of the list answers with `initial`; other calls answer with whatever `handler` returns
 * (default: 200 with the counts the server would compute). Returns the mock so tests can inspect calls.
 */
function mockApi(initial: ApiComment[], handler?: (url: string, init: RequestInit) => Reply | undefined) {
  const fn = vi.fn(async (url: string, init: RequestInit = {}) => {
    const method = init.method ?? "GET";
    const custom = handler?.(url, init);
    const reply: Reply = custom ?? (method === "GET" ? { body: { comments: initial } } : { body: {} });
    const status = reply.status ?? 200;
    return { ok: status < 400, status, json: async () => reply.body };
  });
  vi.stubGlobal("fetch", fn);
  return fn;
}

/** Non-GET calls the component made, as [url, method, parsed body]. */
const writes = (fn: ReturnType<typeof mockApi>) =>
  fn.mock.calls
    .map(([url, init]) => [String(url), (init as RequestInit | undefined)?.method ?? "GET", (init as RequestInit | undefined)?.body] as const)
    .filter(([, method]) => method !== "GET")
    .map(([url, method, body]) => [url, method, body ? JSON.parse(String(body)) : undefined]);

/**
 * Renders the real hook + component together, like DiningHallMenu does (inside the comments sheet,
 * which is now used on every screen size).
 */
function Harness({ hall = "Thorne", meal = "Lunch", day = "2026-11-12" }: { hall?: string; meal?: string; day?: string }) {
  const thread = useComments(hall, meal, day);
  return <Comments thread={thread} />;
}

/** A promise plus the function that resolves it, to hold a mocked request "in flight" until the test says so. */
function gate() {
  let release: () => void = () => {};
  const promise = new Promise<void>((r) => (release = r));
  return { promise, release };
}

const item = async (text: string) => (await screen.findByText(text)).closest("li") as HTMLElement;
const up = (li: HTMLElement) => within(li).getByRole("button", { name: "Upvote" });
const down = (li: HTMLElement) => within(li).getByRole("button", { name: "Downvote" });

beforeEach(() => localStorage.setItem("authToken", "t"));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  localStorage.clear();
});

describe("Comments: list", () => {
  it("loads today's comments for the hall and meal", async () => {
    const fn = mockApi([comment()]);
    render(<Harness />);
    await screen.findByText("The soup was great");
    expect(String(fn.mock.calls[0][0])).toMatch(/\/api\/comments\/Thorne\/Lunch$/);
  });

  it("shows the author, a letter avatar colored by their id, the text and a relative time", async () => {
    mockApi([comment()]);
    render(<Harness />);
    const li = await item("The soup was great");
    expect(within(li).getByText("bo")).toBeInTheDocument();
    const avatar = within(li).getByTestId("avatar");
    expect(avatar).toHaveTextContent("B");
    expect(avatar).toHaveStyle({ backgroundColor: avatarColors(BO_ID).bg });
    expect(within(li).getByText("5 min ago")).toBeInTheDocument();
  });

  it("shows the up and down counts separately (3 and 1, not a combined 2)", async () => {
    mockApi([comment()]);
    render(<Harness />);
    const li = await item("The soup was great");
    expect(up(li)).toHaveTextContent("3");
    expect(down(li)).toHaveTextContent("1");
    expect(within(li).queryByText("2")).not.toBeInTheDocument();
  });

  it("tags your own comments with 'You' and a Delete button, and nobody else's", async () => {
    mockApi([
      comment({ id: "mine", body: "mine", author: { id: ANN_ID, username: "ann" }, isMine: true }),
      comment({ id: "theirs", body: "theirs" }),
    ]);
    render(<Harness />);
    const mine = await item("mine");
    const theirs = await item("theirs");
    expect(within(mine).getByText("You")).toBeInTheDocument();
    expect(within(mine).getByRole("button", { name: "Delete comment" })).toBeInTheDocument();
    expect(within(theirs).queryByText("You")).not.toBeInTheDocument();
    expect(within(theirs).queryByRole("button", { name: "Delete comment" })).not.toBeInTheDocument();
  });

  it("shows markup in a comment as literal text (never as HTML)", async () => {
    const evil = '<img src=x onerror="alert(1)"><script>alert(1)</script>';
    mockApi([comment({ body: evil })]);
    const { container } = render(<Harness />);
    expect(await screen.findByText(evil)).toBeInTheDocument();
    expect(container.querySelector("script, img")).toBeNull();
  });

  it("says so when there are no comments yet", async () => {
    mockApi([]);
    render(<Harness />);
    expect(await screen.findByText(/no comments yet/i)).toBeInTheDocument();
  });

  it("shows an error instead of an empty list when loading fails", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    mockApi([], (_url, init) => ((init.method ?? "GET") === "GET" ? { status: 500, body: { message: "boom" } } : undefined));
    render(<Harness />);
    expect(await screen.findByText(/couldn't load comments/i)).toBeInTheDocument();
  });
});

describe("Comments: the comment box", () => {
  const box = () => screen.getByPlaceholderText("Share your thoughts here…");
  const postButton = () => screen.getByRole("button", { name: "Post" });

  it("has the placeholder, a counter, and Post disabled until there is text", async () => {
    mockApi([]);
    render(<Harness />);
    await screen.findByText(/no comments yet/i);
    expect(screen.getByText("0/500")).toBeInTheDocument();
    expect(postButton()).toBeDisabled();
    await userEvent.type(box(), "Yum");
    expect(screen.getByText("3/500")).toBeInTheDocument();
    expect(postButton()).toBeEnabled();
  });

  it("keeps Post disabled for whitespace only and above 500 characters", async () => {
    mockApi([]);
    render(<Harness />);
    await screen.findByText(/no comments yet/i);
    fireEvent.change(box(), { target: { value: "    " } });
    expect(postButton()).toBeDisabled();
    fireEvent.change(box(), { target: { value: "a".repeat(501) } });
    expect(screen.getByText("501/500")).toBeInTheDocument();
    expect(postButton()).toBeDisabled();
    fireEvent.change(box(), { target: { value: "a".repeat(500) } });
    expect(postButton()).toBeEnabled();
  });

  it("posts the text for this hall and meal, puts the new comment on top and clears the box", async () => {
    const created = comment({ id: "new", body: "Fresh take", createdAt: new Date().toISOString(), isMine: true, upvotes: 0, downvotes: 0, author: { id: ANN_ID, username: "ann" } });
    const fn = mockApi([comment()], (_url, init) => (init.method === "POST" ? { status: 201, body: created } : undefined));
    render(<Harness />);
    await screen.findByText("The soup was great");
    await userEvent.type(box(), "Fresh take");
    await userEvent.click(postButton());
    await screen.findByText("Fresh take", { selector: "li *" });
    expect(writes(fn)).toEqual([[expect.stringMatching(/\/api\/comments$/), "POST", { hall: "Thorne", meal: "Lunch", body: "Fresh take" }]]);
    const bodies = screen.getAllByRole("listitem").map((li) => li.textContent ?? "");
    expect(bodies[0]).toContain("Fresh take");
    expect(box()).toHaveValue("");
  });

  it("keeps the text and shows the server's message when posting fails (e.g. rate limited)", async () => {
    mockApi([], (_url, init) => (init.method === "POST" ? { status: 429, body: { message: "Slow down" } } : undefined));
    render(<Harness />);
    await screen.findByText(/no comments yet/i);
    await userEvent.type(box(), "spam");
    await userEvent.click(postButton());
    expect(await screen.findByRole("alert")).toHaveTextContent("Slow down");
    expect(box()).toHaveValue("spam");
  });

  // Changed 2026-12-21 (owner): the sheet is used on every screen size now, so there is one layout:
  // the list scrolls and the box is pinned below it. The inline-desktop variant and its test are gone.
  // Review finding 1: a post's answer must not land in a list that now belongs to another hall or meal.
  it("does not add a posted comment to another hall's list if the user switched while it was being saved", async () => {
    const hold = gate();
    const created = comment({ id: "new", body: "Fresh take", isMine: true });
    const fn = vi.fn(async (url: string, init: RequestInit = {}) => {
      if (init.method === "POST") {
        await hold.promise;
        return { ok: true, status: 201, json: async () => created };
      }
      const comments = url.includes("/Thorne/") ? [comment()] : [];
      return { ok: true, status: 200, json: async () => ({ comments }) };
    });
    vi.stubGlobal("fetch", fn);
    const { rerender } = render(<Harness hall="Thorne" />);
    await screen.findByText("The soup was great");
    await userEvent.type(box(), "Fresh take");
    await userEvent.click(postButton());
    rerender(<Harness hall="Moulton" />); // switch while the POST is still in flight
    await screen.findByText(/no comments yet/i);
    hold.release();
    await waitFor(() => expect(box()).toHaveValue("")); // the post finished (and was saved on the server)
    expect(screen.queryByText("Fresh take", { selector: "li *" })).not.toBeInTheDocument();
    expect(screen.getByText(/no comments yet/i)).toBeInTheDocument();
  });

  it("puts the box below the list (pinned at the bottom of the sheet, like Instagram)", async () => {
    mockApi([comment()]);
    render(<Harness />);
    const li = await item("The soup was great");
    expect(box().compareDocumentPosition(li) & Node.DOCUMENT_POSITION_PRECEDING).toBeTruthy();
  });
});

// Review finding 2: the list belongs to one hall + meal + server day.
// SystemDesign.md #58: the loaded list is merged with what was posted meanwhile, it doesn't replace it.
describe("Comments: posting while the list is still loading", () => {
  /**
   * Opens the comments with the list held back, posts "Too salty", then lets the list arrive.
   * @param loaded The comments in the list that arrives last.
   */
  async function postThenLoad(loaded: ApiComment[]) {
    const list = gate();
    const created = comment({ id: "new", body: "Too salty", author: { id: ANN_ID, username: "ann" }, isMine: true, upvotes: 0, downvotes: 0 });
    vi.stubGlobal("fetch", vi.fn(async (_url: string, init: RequestInit = {}) => {
      if (init.method === "POST") return { ok: true, status: 201, json: async () => created };
      await list.promise;
      return { ok: true, status: 200, json: async () => ({ comments: loaded }) };
    }));
    render(<Harness />);
    const box = screen.getByRole("textbox", { name: "Write a comment" });
    await userEvent.type(box, "Too salty");
    await userEvent.click(screen.getByRole("button", { name: "Post" }));
    await waitFor(() => expect(box).toHaveValue("")); // the box is cleared once the comment is saved
    list.release();
    await screen.findByText("The soup was great");
  }

  it("keeps the new comment, on top of the older ones, when the list arrives", async () => {
    await postThenLoad([comment()]); // the server read the list before the comment was saved
    const newest = screen.getByText("Too salty");
    const older = screen.getByText("The soup was great");
    expect(newest.compareDocumentPosition(older) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("shows the new comment once when the list already contains it", async () => {
    await postThenLoad([comment({ id: "new", body: "Too salty", isMine: true }), comment()]);
    expect(screen.getAllByText("Too salty")).toHaveLength(1);
  });
});

describe("Comments: a new day", () => {
  it("reloads when the server day changes, even if hall and meal stay the same (e.g. Brunch → Brunch at midnight)", async () => {
    const fn = vi.fn(async () => ({
      ok: true,
      status: 200,
      json: async () => ({ comments: fn.mock.calls.length === 1 ? [comment({ body: "yesterday's" })] : [comment({ id: "t", body: "today's" })] }),
    }));
    vi.stubGlobal("fetch", fn);
    const { rerender } = render(<Harness meal="Brunch" day="2026-11-14" />);
    await screen.findByText("yesterday's");
    rerender(<Harness meal="Brunch" day="2026-11-15" />);
    await screen.findByText("today's");
    expect(screen.queryByText("yesterday's")).not.toBeInTheDocument();
    expect(fn).toHaveBeenCalledTimes(2);
  });

  it("does not load before the day is known (schedule still loading)", async () => {
    const fn = mockApi([comment()]);
    render(<Harness day="" />);
    await new Promise((r) => setTimeout(r, 20));
    expect(fn).not.toHaveBeenCalled();
  });
});

describe("Comments: voting", () => {
  /** Server replies for votes: counts as the server would compute them from the starting 3 up / 1 down. */
  const voteServer = (start: ApiComment) => (url: string, init: RequestInit): Reply | undefined => {
    if (!url.endsWith("/vote")) return undefined;
    const base = { up: start.upvotes - (start.myVote === 1 ? 1 : 0), down: start.downvotes - (start.myVote === -1 ? 1 : 0) };
    if (init.method === "DELETE") return { body: { upvotes: base.up, downvotes: base.down, myVote: 0 } };
    const value = JSON.parse(String(init.body)).value as 1 | -1;
    return { body: { upvotes: base.up + (value === 1 ? 1 : 0), downvotes: base.down + (value === -1 ? 1 : 0), myVote: value } };
  };

  it("👍 with no vote sends PUT 1, counts 4/1 and marks the button pressed", async () => {
    const start = comment();
    const fn = mockApi([start], voteServer(start));
    render(<Harness />);
    const li = await item("The soup was great");
    expect(up(li)).toHaveAttribute("aria-pressed", "false");
    await userEvent.click(up(li));
    expect(up(li)).toHaveTextContent("4");
    expect(down(li)).toHaveTextContent("1");
    expect(up(li)).toHaveAttribute("aria-pressed", "true");
    expect(writes(fn)).toEqual([[expect.stringMatching(/\/api\/comments\/c1\/vote$/), "PUT", { value: 1 }]]);
  });

  it("👍 again removes the vote with DELETE (back to 3/1)", async () => {
    const start = comment({ upvotes: 4, myVote: 1 });
    const fn = mockApi([start], voteServer(start));
    render(<Harness />);
    const li = await item("The soup was great");
    await userEvent.click(up(li));
    await waitFor(() => expect(up(li)).toHaveTextContent("3"));
    expect(up(li)).toHaveAttribute("aria-pressed", "false");
    expect(writes(fn)).toEqual([[expect.stringMatching(/\/api\/comments\/c1\/vote$/), "DELETE", undefined]]);
  });

  it("👎 while upvoted switches the vote with PUT -1 (up -1, down +1)", async () => {
    const start = comment({ upvotes: 4, downvotes: 1, myVote: 1 });
    const fn = mockApi([start], voteServer(start));
    render(<Harness />);
    const li = await item("The soup was great");
    await userEvent.click(down(li));
    expect(up(li)).toHaveTextContent("3");
    expect(down(li)).toHaveTextContent("2");
    expect(down(li)).toHaveAttribute("aria-pressed", "true");
    expect(up(li)).toHaveAttribute("aria-pressed", "false");
    expect(writes(fn)).toEqual([[expect.stringMatching(/\/vote$/), "PUT", { value: -1 }]]);
  });

  it("updates the counts at once, before the server answers (optimistic)", async () => {
    let release: () => void = () => {};
    const gate = new Promise<void>((r) => (release = r));
    const fn = vi.fn(async (url: string, init: RequestInit = {}) => {
      if ((init.method ?? "GET") === "GET") return { ok: true, status: 200, json: async () => ({ comments: [comment()] }) };
      await gate;
      return { ok: true, status: 200, json: async () => ({ upvotes: 4, downvotes: 1, myVote: 1 }) };
    });
    vi.stubGlobal("fetch", fn);
    render(<Harness />);
    const li = await item("The soup was great");
    await userEvent.click(up(li));
    expect(up(li)).toHaveTextContent("4"); // the server has not answered yet
    release();
    await waitFor(() => expect(fn).toHaveBeenCalledTimes(2));
  });

  it("rolls the counts back and shows an error when the vote fails", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    mockApi([comment()], (url) => (url.endsWith("/vote") ? { status: 500, body: { message: "boom" } } : undefined));
    render(<Harness />);
    const li = await item("The soup was great");
    await userEvent.click(up(li));
    expect(await screen.findByRole("alert")).toBeInTheDocument();
    expect(up(li)).toHaveTextContent("3");
    expect(up(li)).toHaveAttribute("aria-pressed", "false");
  });

  it("colors only your vote: a picked 👍 is green, a picked 👎 is red, unpicked ones stay grey", async () => {
    mockApi([comment({ id: "u", body: "upvoted", myVote: 1 }), comment({ id: "d", body: "downvoted", myVote: -1 }), comment({ id: "n", body: "none" })]);
    render(<Harness />);
    const upvoted = await item("upvoted");
    const downvoted = await item("downvoted");
    const none = await item("none");
    expect(up(upvoted)).toHaveClass("text-green-700");
    expect(down(upvoted)).toHaveClass("text-ink-soft");
    expect(down(downvoted)).toHaveClass("text-brick");
    expect(up(downvoted)).toHaveClass("text-ink-soft");
    expect(up(none)).toHaveClass("text-ink-soft");
    expect(down(none)).toHaveClass("text-ink-soft");
  });

  // Review finding 3: one vote request per comment at a time (a per-comment lock, like Go's Mutex.TryLock):
  // a press while one is in flight is dropped, so two answers can never arrive out of order.
  it("locks a comment's vote buttons while its vote is being saved, and drops extra presses", async () => {
    const hold = gate();
    const fn = vi.fn(async (url: string, init: RequestInit = {}) => {
      if ((init.method ?? "GET") === "GET") return { ok: true, status: 200, json: async () => ({ comments: [comment(), comment({ id: "c2", body: "other" })] }) };
      await hold.promise;
      return { ok: true, status: 200, json: async () => ({ upvotes: 4, downvotes: 1, myVote: 1 }) };
    });
    vi.stubGlobal("fetch", fn);
    render(<Harness />);
    const li = await item("The soup was great");
    await userEvent.click(up(li));
    expect(up(li)).toBeDisabled();
    expect(down(li)).toBeDisabled();
    // Owner, 2026-12-21: no "busy" spinner cursor while locked; the save is too quick to need one.
    expect(up(li)).not.toHaveClass("disabled:cursor-wait");
    expect(within(li).getByRole("group", { name: "Votes" })).toHaveAttribute("aria-busy", "true");
    await userEvent.click(up(li)); // dropped: no second request
    expect(writes(fn)).toHaveLength(1);
    // Other comments are not locked.
    expect(up(await item("other"))).toBeEnabled();
    hold.release();
    await waitFor(() => expect(up(li)).toBeEnabled());
    expect(within(li).getByRole("group", { name: "Votes" })).toHaveAttribute("aria-busy", "false");
    expect(up(li)).toHaveTextContent("4");
    expect(up(li)).toHaveAttribute("aria-pressed", "true");
  });

  it("unlocks after a failed vote too", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    mockApi([comment()], (url) => (url.endsWith("/vote") ? { status: 500, body: { message: "boom" } } : undefined));
    render(<Harness />);
    const li = await item("The soup was great");
    await userEvent.click(up(li));
    await screen.findByRole("alert");
    expect(up(li)).toBeEnabled();
  });

  it("lets you vote on your own comment", async () => {
    const start = comment({ isMine: true, author: { id: ANN_ID, username: "ann" } });
    mockApi([start], voteServer(start));
    render(<Harness />);
    const li = await item("The soup was great");
    expect(up(li)).toBeEnabled();
    await userEvent.click(up(li));
    expect(up(li)).toHaveTextContent("4");
  });
});

describe("Comments: deleting your own", () => {
  it("asks first, then deletes and removes it from the list", async () => {
    const fn = mockApi([comment({ isMine: true, author: { id: ANN_ID, username: "ann" } })], (_url, init) =>
      init.method === "DELETE" ? { body: { id: "c1", deleted: true } } : undefined,
    );
    render(<Harness />);
    const li = await item("The soup was great");
    await userEvent.click(within(li).getByRole("button", { name: "Delete comment" }));
    expect(writes(fn)).toEqual([]); // nothing sent before confirming
    await userEvent.click(screen.getByRole("button", { name: "Confirm" }));
    await waitFor(() => expect(screen.queryByText("The soup was great")).not.toBeInTheDocument());
    expect(writes(fn)).toEqual([[expect.stringMatching(/\/api\/comments\/c1$/), "DELETE", undefined]]);
  });

  it("Cancel keeps the comment and sends nothing", async () => {
    const fn = mockApi([comment({ isMine: true, author: { id: ANN_ID, username: "ann" } })]);
    render(<Harness />);
    const li = await item("The soup was great");
    await userEvent.click(within(li).getByRole("button", { name: "Delete comment" }));
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.getByText("The soup was great")).toBeInTheDocument();
    expect(writes(fn)).toEqual([]);
  });
});
