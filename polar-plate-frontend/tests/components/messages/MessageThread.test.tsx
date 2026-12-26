import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import MessageThread from "@/components/messages/MessageThread";

// Step 10, slice 4: opening a message shows its whole thread. Today's threads can be answered; older ones are read-only.

const comment = (id: string, body: string, username: string, over = {}) => ({
  id, parentId: id === "top" ? null : "top", body, createdAt: new Date(Date.now() - 300_000).toISOString(),
  author: { id: `u-${username}`, username }, upvotes: 0, downvotes: 0, myVote: 0, isMine: username === "ann", replies: [] as object[], ...over,
});
const MENU = [{ category: "Main Course", items: ["Baked Ziti", "Veggie Burger"] }, { category: "Desserts", items: ["Apple Crisp"] }];
const thread = (over = {}) => ({
  meal: { date: "2026-11-12", hall: "Thorne", meal: "Lunch", items: MENU },
  canReply: true,
  highlightId: "r2",
  comment: comment("top", "Great soup", "ann", { replies: [comment("r1", "Too salty", "cy"), comment("r2", "Agreed @ann", "bob")] }),
  ...over,
});

type Answer = { status?: number; body: unknown };
/** Mocks fetch: the thread GET answers with `loaded`, "mark as read" with 200, anything else with `other`. */
function mockApi(loaded: Answer, other?: (url: string, init: RequestInit) => Answer | undefined) {
  const fn = vi.fn(async (url: string, init: RequestInit = {}) => {
    const answer = other?.(url, init) ?? (url.endsWith("/thread") ? loaded : { body: {} });
    const status = answer.status ?? 200;
    return { ok: status < 400, status, json: async () => answer.body };
  });
  vi.stubGlobal("fetch", fn);
  return fn;
}
/** Calls that change something, as "METHOD path". */
const writes = (fn: ReturnType<typeof mockApi>) =>
  fn.mock.calls.filter(([, init]) => init?.method).map(([url, init]) => `${init?.method} ${String(url).replace(/^.*\/api/, "/api")}`);
const posted = (fn: ReturnType<typeof mockApi>) =>
  fn.mock.calls.filter(([, init]) => init?.method === "POST").map(([, init]) => JSON.parse(String(init?.body)));
const item = async (text: string | RegExp) => (await screen.findByText(text)).closest("li") as HTMLElement;

beforeEach(() => localStorage.setItem("authToken", "t"));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  localStorage.clear();
});

describe("MessageThread: reading", () => {
  it("shows the meal and the whole thread, already opened, and points out the comment the message is about", async () => {
    const fn = mockApi({ body: thread() });
    render(<MessageThread messageId="m1" onRead={() => {}} />);
    expect(await item("Great soup")).toBeInTheDocument();
    expect(String(fn.mock.calls[0][0])).toMatch(/\/api\/messages\/m1\/thread$/);
    expect(screen.getByText(/Thorne Lunch/)).toBeInTheDocument();
    expect(screen.getByText("Too salty")).toBeInTheDocument();
    expect(await item(/Agreed/)).toHaveAttribute("aria-current", "true");
    expect(await item("Too salty")).not.toHaveAttribute("aria-current");
  });

  it("marks the message as read once it is shown, then tells the page (to refresh the badge)", async () => {
    const fn = mockApi({ body: thread() });
    const onRead = vi.fn();
    render(<MessageThread messageId="m1" onRead={onRead} />);
    await waitFor(() => expect(onRead).toHaveBeenCalledTimes(1));
    expect(writes(fn)).toEqual(["PUT /api/messages/m1/read"]);
  });

  it("a missing message says so, without calling it expired, and is not marked as read", async () => {
    const fn = mockApi({ status: 404, body: { message: "Message not found" } });
    const onRead = vi.fn();
    render(<MessageThread messageId="m1" onRead={onRead} />);
    expect(await screen.findByText(/no longer available/i)).not.toHaveTextContent(/expired/i);
    expect(writes(fn)).toEqual([]);
    expect(onRead).not.toHaveBeenCalled();
  });

  it("a server error is not reported as a missing message", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    mockApi({ status: 500, body: { message: "boom" } });
    render(<MessageThread messageId="m1" onRead={() => {}} />);
    expect(await screen.findByText(/couldn't load this conversation/i)).toBeInTheDocument();
  });

  it("still shows the thread when marking it as read fails", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const onRead = vi.fn();
    const fn = mockApi({ body: thread() }, (_url, init) => (init.method === "PUT" ? { status: 500, body: {} } : undefined));
    render(<MessageThread messageId="m1" onRead={onRead} />);
    await waitFor(() => expect(writes(fn)).toHaveLength(1));
    expect(screen.getByText("Great soup")).toBeInTheDocument();
    expect(onRead).not.toHaveBeenCalled();
  });
});

describe("MessageThread: answering today's thread", () => {
  const box = () => screen.getByLabelText("Write a comment");
  const saved = (body: string) => (_url: string, init: RequestInit) =>
    init.method === "POST" ? { status: 201, body: comment("new", body, "ann") } : undefined;

  it("the box answers the thread without pressing Reply first", async () => {
    const fn = mockApi({ body: thread() }, saved("On my way"));
    render(<MessageThread messageId="m1" onRead={() => {}} />);
    await screen.findByText("Great soup");
    await userEvent.type(box(), "On my way");
    await userEvent.click(screen.getByRole("button", { name: "Post" }));
    expect(await item("On my way")).toBeInTheDocument();
    expect(posted(fn)).toEqual([{ hall: "Thorne", meal: "Lunch", body: "On my way", parentId: "top" }]);
    expect(box()).toHaveValue("");
  });

  it("Reply on someone's reply starts with their @name", async () => {
    const fn = mockApi({ body: thread() }, saved("@bob thanks"));
    render(<MessageThread messageId="m1" onRead={() => {}} />);
    await userEvent.click(within(await item(/Agreed/)).getByRole("button", { name: "Reply to bob" }));
    expect(box()).toHaveValue("@bob ");
    await userEvent.type(box(), "thanks");
    await userEvent.click(screen.getByRole("button", { name: "Post" }));
    await waitFor(() => expect(posted(fn)).toEqual([{ hall: "Thorne", meal: "Lunch", body: "@bob thanks", parentId: "r2" }]));
  });

  it("votes work here too", async () => {
    mockApi({ body: thread() }, (url) => (url.endsWith("/vote") ? { body: { upvotes: 1, downvotes: 0, myVote: 1 } } : undefined));
    render(<MessageThread messageId="m1" onRead={() => {}} />);
    const reply = await item("Too salty");
    await userEvent.click(within(reply).getByRole("button", { name: "Upvote" }));
    await waitFor(() => expect(within(reply).getByRole("button", { name: "Upvote" })).toHaveTextContent("1"));
  });

  it("deleting the top comment ends the conversation: no empty thread or box is left", async () => {
    mockApi({ body: thread({ comment: comment("top", "Great soup", "ann") }) });
    render(<MessageThread messageId="m1" onRead={() => {}} />);
    await userEvent.click(await screen.findByRole("button", { name: "Delete comment" }));
    await userEvent.click(screen.getByRole("button", { name: "Confirm" }));
    expect(await screen.findByText(/no longer available/i)).toBeInTheDocument();
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
  });
});

describe("MessageThread: an earlier day", () => {
  it("is read-only: explains why, and has no box and no Reply, vote or Delete buttons", async () => {
    mockApi({ body: thread({ canReply: false }) });
    render(<MessageThread messageId="m1" onRead={() => {}} />);
    await screen.findByText("Great soup");
    expect(screen.getByText("Too salty")).toBeInTheDocument();
    expect(screen.getByText(/only reply to today's meals/i)).toBeInTheDocument();
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /reply to|vote|delete/i })).not.toBeInTheDocument();
  });
});

// Asked for by the owner: show what was served, between the hall/meal/date line and the conversation.
describe("MessageThread: the meal", () => {
  const isBefore = (a: HTMLElement, b: HTMLElement) => Boolean(a.compareDocumentPosition(b) & Node.DOCUMENT_POSITION_FOLLOWING);

  it("shows the main dishes between the heading and the conversation, and the rest on request", async () => {
    mockApi({ body: thread() });
    render(<MessageThread messageId="m1" onRead={() => {}} />);
    const dish = await screen.findByText("Baked Ziti");
    expect(isBefore(screen.getByRole("heading", { name: /Thorne Lunch/ }), dish)).toBe(true);
    expect(isBefore(dish, screen.getByText("Great soup"))).toBe(true);
    expect(screen.getByText("Veggie Burger")).toBeInTheDocument();
    expect(screen.queryByText("Apple Crisp")).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "View full menu" }));
    expect(screen.getByText("Apple Crisp")).toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Show main dishes only" }));
    expect(screen.queryByText("Apple Crisp")).not.toBeInTheDocument();
  });

  it("says so when no menu was saved for the meal, without a button", async () => {
    mockApi({ body: thread({ meal: { date: "2026-11-12", hall: "Thorne", meal: "Lunch", items: null } }) });
    render(<MessageThread messageId="m1" onRead={() => {}} />);
    expect(await screen.findByText("Menu not available.")).toBeInTheDocument();
    expect(screen.queryByRole("button", { name: /full menu/i })).not.toBeInTheDocument();
  });
});
