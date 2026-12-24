import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import MessageList from "@/components/profile/MessageList";

// Step 10, slice 4: the inbox; since Step 12, slice 5 the lower part of the Notifications page. One row per message; a row links to the thread it is about.

/** Builds a message as GET /api/messages returns it. */
const message = (over = {}) => ({
  id: "m1",
  kind: "reply",
  createdAt: new Date(Date.now() - 300_000).toISOString(),
  read: false,
  body: "Too salty @ann",
  from: { id: "u-bo", username: "bo" },
  meal: { date: "2026-11-12", hall: "Thorne", meal: "Lunch" },
  ...over,
});
/** Mocks the one request the list makes. */
function mockApi(messages: object[], status = 200) {
  const fn = vi.fn(async (_url: string) => ({ ok: status < 400, status, json: async () => (status < 400 ? { messages } : { message: "boom" }) }));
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

describe("MessageList", () => {
  it("shows who did what, the text, the meal and when, and links to the thread", async () => {
    const fn = mockApi([message()]);
    render(<MessageList />);
    const row = await screen.findByRole("listitem");
    expect(String(fn.mock.calls[0][0])).toMatch(/\/api\/messages$/);
    expect(row).toHaveTextContent("bo replied to you");
    expect(row).toHaveTextContent("Too salty @ann");
    expect(row).toHaveTextContent("Thorne Lunch");
    expect(row).toHaveTextContent("5 min ago");
    expect(within(row).getByRole("link")).toHaveAttribute("href", "/profile/notifications/m1");
  });

  it("says 'tagged you' for a mention, and keeps the server's order", async () => {
    mockApi([message({ id: "m2", kind: "mention", from: { id: "u-cy", username: "cy" } }), message()]);
    render(<MessageList />);
    const rows = await screen.findAllByRole("listitem");
    expect(rows[0]).toHaveTextContent("cy tagged you");
    expect(rows[1]).toHaveTextContent("bo replied to you");
  });

  it("marks unread messages in words, not only by color", async () => {
    mockApi([message(), message({ id: "m2", read: true })]);
    render(<MessageList />);
    const [unread, read] = await screen.findAllByRole("listitem");
    expect(within(unread).getByText("Unread")).toBeInTheDocument();
    expect(within(read).queryByText("Unread")).not.toBeInTheDocument();
  });

  // Asked for by the owner: read rows were see-through and got lost in the page background.
  it("read rows have a solid background too; unread ones also get a brick edge", async () => {
    mockApi([message(), message({ id: "m2", read: true })]);
    render(<MessageList />);
    const [unread, read] = await screen.findAllByRole("link");
    expect(read).toHaveClass("bg-cream-light");
    expect(read).not.toHaveClass("border-l-brick");
    expect(unread).toHaveClass("bg-white", "border-l-brick");
  });

  it("shows markup in a message as plain text", async () => {
    mockApi([message({ body: "<img src=x>" })]);
    const { container } = render(<MessageList />);
    expect(await screen.findByText("<img src=x>")).toBeInTheDocument();
    expect(container.querySelector("img")).toBeNull();
  });

  it("explains an empty inbox, including the 7 days", async () => {
    mockApi([]);
    render(<MessageList />);
    expect(await screen.findByText("No replies or tags yet")).toBeInTheDocument();
    expect(screen.getByText(/7 days/)).toBeInTheDocument();
  });

  it("says so when loading fails", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    mockApi([], 500);
    render(<MessageList />);
    expect(await screen.findByText("Couldn't load your replies and tags.")).toBeInTheDocument();
  });
});
