import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import PublicProfile from "@/components/profile/PublicProfile";
import RatingHistory from "@/components/profile/RatingHistory";

// Step 14, slice 3: the comments under each rating, on your History and on a friend's profile
// (SystemDesign.md #46). The server decides who may read, write and delete; these tests check that the page
// shows that. ann owns the ratings; fay is her friend.
vi.mock("react-toastify", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

type Comment = {
  id: string; parentId: string | null; replies: unknown[]; body: string; createdAt: string; author: { id: string; username: string }; isMine: boolean; canDelete: boolean;
};
const ANN = { id: "u-ann", username: "ann" };
const FAY = { id: "u-fay", username: "fay" };
const minutesAgo = (m: number) => new Date(Date.now() - m * 60_000).toISOString();
/** A comment by fay as ann sees it: not hers, but she may delete it because the rating is hers. */
const comment = (id: string, over: Partial<Comment> = {}): Comment => ({
  id, parentId: null, replies: [], body: `body ${id}`, createdAt: minutesAgo(5), author: FAY, isMine: false, canDelete: true, ...over,
});
/** One history entry; its rating id is `r-<hall>`. */
const entry = (hall: string, commentCount: number, note: string | null = null) => ({
  ratingId: `r-${hall}`, mealId: `m-${hall}`, serviceDate: "2026-11-12", hall, mealType: "Lunch", items: null,
  score: 4, ratedAt: "2026-11-12T17:00:00.000Z", isFavorite: false, commentCount, note,
});

/**
 * Fake server. `threads` maps a rating id to its comments; posts and deletes change them like the real one.
 * `intercept` can answer a request first (to fail it or hold it); return undefined to let it through.
 */
function fakeServer(
  entries: object[],
  threads: Record<string, unknown[]> = {},
  intercept: (method: string, path: string) => Promise<{ status: number; body: object } | undefined> | undefined = () => undefined,
) {
  const calls: { method: string; path: string; body?: unknown }[] = [];
  vi.stubGlobal("fetch", async (url: string, init: RequestInit = {}) => {
    const method = init.method ?? "GET";
    const path = new URL(url, "http://x").pathname.replace(/^.*(?=\/api\/)/, "");
    const body = init.body ? JSON.parse(String(init.body)) : undefined;
    if (path.startsWith("/api/rating-comments")) calls.push({ method, path, ...(body && { body }) });
    const answer = (json: object, status = 200) => ({ ok: status < 400, status, json: async () => json });
    const special = await intercept(method, path);
    if (special) return answer(special.body, special.status);
    if (path.endsWith("/profile")) {
      return answer({ user: { ...ANN, bio: null }, friendCount: 1, ratingCount: entries.length, relation: "friends", streak: null });
    }
    if (path.endsWith("/history")) return answer({ entries, total: entries.length });
    const id = path.split("/").pop()!;
    if (method === "POST") {
      const created = comment("new", { body: body.body, createdAt: new Date().toISOString(), author: ANN, isMine: true });
      threads[body.ratingId] = [...(threads[body.ratingId] ?? []), created];
      return answer(created, 201);
    }
    if (method === "DELETE") {
      for (const key of Object.keys(threads)) threads[key] = (threads[key] as Comment[]).filter((c) => c.id !== id);
      return answer({ id, deleted: true });
    }
    return answer({ comments: threads[id] ?? [], people: [] });
  });
  return calls;
}

/** The card of one hall's lunch. */
const card = async (hall: string) => (await screen.findByRole("heading", { name: `${hall} Lunch` })).closest("li")!;
/** The "Comments (n)" button of a card. */
const toggle = async (hall: string) => within(await card(hall)).getByRole("button", { name: /^Comments \(\d+\)$/ });
/** The open thread of a card. */
const thread = (hall: string) => screen.findByRole("region", { name: `Comments on ${hall} Lunch` });
/** Opens a card's thread and waits until its comments have loaded. */
async function open(hall: string) {
  await userEvent.click(await toggle(hall));
  const region = await thread(hall);
  await within(region).findByRole("textbox");
  return within(region);
}
/** The text of each comment in a thread, top to bottom. */
const items = (t: Pick<typeof screen, "queryAllByRole">) => t.queryAllByRole("listitem").map((li) => li.textContent ?? "");
const box = () => screen.getByRole("textbox", { name: "Write a comment" });
const postButton = () => screen.getByRole("button", { name: "Post" });

beforeEach(() => localStorage.setItem("authToken", "t"));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  vi.restoreAllMocks();
  localStorage.clear();
});

describe("rating comments: opening the thread", () => {
  it("every rating shows its number of comments, also 0, and nothing is loaded until you open one", async () => {
    const calls = fakeServer([entry("Thorne", 2), entry("Moulton", 0)]);
    render(<RatingHistory />);
    expect(await toggle("Thorne")).toHaveTextContent("Comments (2)");
    expect(await toggle("Moulton")).toHaveTextContent("Comments (0)");
    expect(await toggle("Thorne")).toHaveAttribute("aria-expanded", "false");
    expect(calls).toEqual([]);
  });

  it("opens in place on that card, in the server's order (oldest first), and closes again", async () => {
    const calls = fakeServer([entry("Thorne", 2), entry("Moulton", 0)], { "r-Thorne": [comment("a"), comment("b")] });
    render(<RatingHistory />);
    const t = await open("Thorne");
    expect(await card("Thorne")).toContainElement(await thread("Thorne"));
    expect(await toggle("Thorne")).toHaveAttribute("aria-expanded", "true");
    expect(items(t)).toEqual([expect.stringContaining("body a"), expect.stringContaining("body b")]);
    expect(calls).toEqual([{ method: "GET", path: "/api/rating-comments/r-Thorne" }]);
    await userEvent.click(await toggle("Thorne"));
    expect(screen.queryByRole("region", { name: "Comments on Thorne Lunch" })).not.toBeInTheDocument();
  });

  it("shows who wrote each comment, with a link to their profile, and when; yours say 'You'", async () => {
    fakeServer([entry("Thorne", 2)], { "r-Thorne": [comment("a"), comment("b", { author: ANN, isMine: true })] });
    render(<RatingHistory />);
    const [fays, anns] = (await open("Thorne")).getAllByRole("listitem").map((li) => within(li));
    expect(fays.getByRole("link", { name: "fay" })).toHaveAttribute("href", "/people/u-fay");
    expect(fays.getByText("5 min ago")).toBeInTheDocument();
    expect(fays.queryByText("You")).not.toBeInTheDocument();
    expect(anns.getByText("You")).toBeInTheDocument();
  });

  it("says so when there are none yet, and shows markup as plain text", async () => {
    const evil = '<img src=x onerror="alert(1)">';
    fakeServer([entry("Thorne", 0), entry("Moulton", 1)], { "r-Moulton": [comment("a", { body: evil })] });
    const { container } = render(<RatingHistory />);
    expect((await open("Thorne")).getByText(/no comments yet/i)).toBeInTheDocument();
    await userEvent.click(await toggle("Moulton"));
    expect(await screen.findByText(evil)).toBeInTheDocument();
    expect(container.querySelector("img[src=x]")).toBeNull();
  });

  it("the number follows the loaded thread when somebody commented since the page opened", async () => {
    fakeServer([entry("Thorne", 1)], { "r-Thorne": [comment("a"), comment("b")] });
    render(<RatingHistory />);
    await open("Thorne");
    expect(await toggle("Thorne")).toHaveTextContent("Comments (2)");
  });

  it("drops a malformed comment instead of crashing", async () => {
    fakeServer([entry("Thorne", 2)], { "r-Thorne": [{ id: 5 }, comment("a")] });
    render(<RatingHistory />);
    expect(items(await open("Thorne"))).toEqual([expect.stringContaining("body a")]);
  });

  // The box waits for the list: a comment posted earlier could be overwritten by the answer still on its way.
  it("while loading there is no box yet; a failed load shows the reason and can be tried again", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    let fail: (answer: { status: number; body: object }) => void = () => {};
    let first = true;
    fakeServer([entry("Thorne", 1)], { "r-Thorne": [comment("a")] }, (_method, path) => {
      if (!path.startsWith("/api/rating-comments") || !first) return undefined;
      first = false;
      return new Promise((resolve) => (fail = resolve));
    });
    render(<RatingHistory />);
    await userEvent.click(await toggle("Thorne"));
    const t = within(await thread("Thorne"));
    expect(t.getByRole("status")).toHaveTextContent(/loading/i);
    expect(t.queryByRole("textbox")).not.toBeInTheDocument();
    fail({ status: 404, body: { message: "Only friends can see this" } });
    expect(await t.findByRole("alert")).toHaveTextContent("Only friends can see this");
    expect(t.queryByRole("textbox")).not.toBeInTheDocument();
    await userEvent.click(t.getByRole("button", { name: "Try again" }));
    expect(await t.findByText("body a")).toBeInTheDocument();
    expect(t.queryByRole("alert")).not.toBeInTheDocument();
  });
});

describe("rating comments: writing", () => {
  it("adds the comment at the bottom, clears the box and raises the number, on that rating only", async () => {
    const calls = fakeServer([entry("Thorne", 1), entry("Moulton", 0)], { "r-Thorne": [comment("a")] });
    render(<RatingHistory />);
    const t = await open("Thorne");
    await userEvent.type(box(), "Thanks! ");
    await userEvent.click(postButton());
    await waitFor(() => expect(items(t)).toEqual([expect.stringContaining("body a"), expect.stringContaining("Thanks!")]));
    expect(calls.at(-1)).toEqual({ method: "POST", path: "/api/rating-comments", body: { ratingId: "r-Thorne", body: "Thanks!" } });
    expect(box()).toHaveValue("");
    expect(await toggle("Thorne")).toHaveTextContent("Comments (2)");
    expect(await toggle("Moulton")).toHaveTextContent("Comments (0)");
  });

  it("Post is off for blank text and above 500 characters, which are kept so they can be shortened", async () => {
    fakeServer([entry("Thorne", 0)]);
    render(<RatingHistory />);
    await open("Thorne");
    expect(postButton()).toBeDisabled();
    fireEvent.change(box(), { target: { value: "   " } });
    expect(postButton()).toBeDisabled();
    fireEvent.change(box(), { target: { value: "a".repeat(501) } });
    expect(screen.getByText("501/500")).toBeInTheDocument();
    expect(postButton()).toBeDisabled();
    fireEvent.change(box(), { target: { value: "a".repeat(500) } });
    expect(postButton()).toBeEnabled();
  });

  it("when posting fails, shows the server's message and keeps the text and the number", async () => {
    const slow = { message: "You're commenting too fast. Try again in a minute." };
    fakeServer([entry("Thorne", 0)], {}, (method) => (method === "POST" ? Promise.resolve({ status: 429, body: slow }) : undefined));
    render(<RatingHistory />);
    const t = await open("Thorne");
    await userEvent.type(box(), "spam");
    await userEvent.click(postButton());
    expect(await t.findByRole("alert")).toHaveTextContent(slow.message);
    expect(box()).toHaveValue("spam");
    expect(await toggle("Thorne")).toHaveTextContent("Comments (0)");
  });
});

describe("rating comments: deleting", () => {
  it("offers Delete only where the server allows it", async () => {
    fakeServer([entry("Thorne", 2)], { "r-Thorne": [comment("a", { canDelete: false }), comment("b", { canDelete: true })] });
    render(<RatingHistory />);
    const [a, b] = (await open("Thorne")).getAllByRole("listitem").map((li) => within(li));
    expect(a.queryByRole("button", { name: "Delete comment" })).not.toBeInTheDocument();
    expect(b.getByRole("button", { name: "Delete comment" })).toBeInTheDocument();
  });

  it("asks first; Cancel keeps it, Confirm removes that comment and lowers the number", async () => {
    const calls = fakeServer([entry("Thorne", 2)], { "r-Thorne": [comment("a"), comment("b")] });
    render(<RatingHistory />);
    const t = await open("Thorne");
    const first = () => within(t.getAllByRole("listitem")[0]);
    await userEvent.click(first().getByRole("button", { name: "Delete comment" }));
    await userEvent.click(first().getByRole("button", { name: "Cancel" }));
    expect(calls.every((c) => c.method === "GET")).toBe(true);
    await userEvent.click(first().getByRole("button", { name: "Delete comment" }));
    await userEvent.click(first().getByRole("button", { name: "Confirm" }));
    await waitFor(() => expect(items(t)).toEqual([expect.stringContaining("body b")]));
    expect(calls.at(-1)).toEqual({ method: "DELETE", path: "/api/rating-comments/a" });
    expect(await toggle("Thorne")).toHaveTextContent("Comments (1)");
  });

  it("when deleting fails, the comment stays and the server's message is shown", async () => {
    fakeServer([entry("Thorne", 1)], { "r-Thorne": [comment("a")] }, (method) =>
      method === "DELETE" ? Promise.resolve({ status: 404, body: { message: "Comment not found" } }) : undefined,
    );
    render(<RatingHistory />);
    const t = await open("Thorne");
    await userEvent.click(t.getByRole("button", { name: "Delete comment" }));
    await userEvent.click(t.getByRole("button", { name: "Confirm" }));
    expect(await t.findByRole("alert")).toHaveTextContent("Comment not found");
    expect(t.getByText("body a")).toBeInTheDocument();
  });
});

describe("rating comments: who can see them", () => {
  it("your History says you and your friends", async () => {
    fakeServer([entry("Thorne", 0)]);
    render(<RatingHistory />);
    expect((await open("Thorne")).getByText("Only you and your friends can see these comments")).toBeInTheDocument();
  });

  it("a friend's profile names that friend, because it is their friends who can read along; commenting works there too", async () => {
    const calls = fakeServer([entry("Thorne", 0)]);
    render(<PublicProfile userId="u-ann" />);
    const t = await open("Thorne");
    expect(t.getByText("Only ann and ann's friends can see these comments")).toBeInTheDocument();
    await userEvent.type(box(), "Nice");
    await userEvent.click(postButton());
    expect(await t.findByText("Nice", { selector: "li *" })).toBeInTheDocument();
    expect(calls.at(-1)?.body).toEqual({ ratingId: "r-Thorne", body: "Nice" });
    expect(await toggle("Thorne")).toHaveTextContent("Comments (1)");
  });
});

describe("rating comments: deleting the rating", () => {
  /** Opens "Delete rating" on a card and returns the question's text. */
  async function question(hall: string) {
    const inCard = within(await card(hall));
    await userEvent.click(inCard.getByRole("button", { name: new RegExp(`^Actions for ${hall} Lunch`) }));
    await userEvent.click(inCard.getByRole("button", { name: "Delete rating" }));
    return inCard.getByRole("group", { name: "Confirm delete rating" }).textContent;
  }

  it.each([
    [0, null, null],
    [1, null, "1 comment will be deleted too."],
    [2, null, "2 comments will be deleted too."],
    [2, "my note", "Your note and 2 comments will be deleted too."],
  ])("with %i comments and the note %j, the question adds: %s", async (count, note, expected) => {
    fakeServer([entry("Thorne", count, note)]);
    render(<RatingHistory />);
    const text = await question("Thorne");
    if (expected) expect(text).toContain(expected);
    else expect(text).not.toMatch(/deleted too/);
  });

  it("counts a comment that was posted just now", async () => {
    fakeServer([entry("Thorne", 0)]);
    render(<RatingHistory />);
    await open("Thorne");
    await userEvent.type(box(), "hi");
    await userEvent.click(postButton());
    await waitFor(async () => expect(await toggle("Thorne")).toHaveTextContent("Comments (1)"));
    expect(await question("Thorne")).toContain("1 comment will be deleted too.");
  });
});
