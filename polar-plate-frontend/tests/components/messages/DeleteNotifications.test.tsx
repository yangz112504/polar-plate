import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "react-toastify";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import MessageList from "@/components/messages/MessageList";

// Step 18, slice 2: a delete button on every notification, and "Clear all" (SystemDesign.md #53).
vi.mock("react-toastify", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const AS_OF = "2026-12-25T12:00:00.123456Z";
const message = (id: string, username: string, body: string) => ({
  id, kind: "reply", createdAt: new Date().toISOString(), read: true, body,
  from: { id: `u-${username}`, username }, meal: { date: "2026-11-12", hall: "Thorne", meal: "Lunch" }, ratingOwner: null,
});

/**
 * Fake server with two notifications, plus an older page when `older` is set.
 * @param opts.deleteStatus What every DELETE answers; 204 by default.
 * @param opts.olderWait The older page is only answered once this resolves.
 * @returns The DELETE requests made, as path and query.
 */
function mockApi(opts: { older?: boolean; deleteStatus?: number; olderWait?: Promise<void> } = {}) {
  const deletes: string[] = [];
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    const { pathname, searchParams, search } = new URL(url, "http://x");
    const answer = (body: object, status = 200) => ({ ok: status < 400, status, json: async () => body });
    if (init?.method === "DELETE") {
      deletes.push(pathname.replace(/^.*(?=\/api\/)/, "") + search);
      return answer({ message: "boom" }, opts.deleteStatus ?? 204);
    }
    if (searchParams.has("before")) {
      await opts.olderWait;
      return answer({ messages: [message("m3", "cy", "older")], asOf: "later", nextCursor: null });
    }
    return answer({ messages: [message("m1", "bo", "Too salty"), message("m2", "al", "Agreed")], asOf: AS_OF, nextCursor: opts.older ? "c1" : null });
  });
  return deletes;
}
const deleteButton = (name: string) => screen.findByRole("button", { name: `Delete notification: ${name} replied to you` });
/** Presses "Clear all" and returns the question that appears. */
async function askClearAll() {
  await userEvent.click(await screen.findByRole("button", { name: "Clear all" }));
  return within(screen.getByRole("group", { name: "Confirm clear all" }));
}

beforeEach(() => localStorage.setItem("authToken", "t"));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.clearAllMocks();
  localStorage.clear();
});

describe("deleting one notification", () => {
  it("removes that row at once, without a question, and keeps the others", async () => {
    const deletes = mockApi();
    render(<MessageList />);
    await userEvent.click(await deleteButton("bo"));
    await waitFor(() => expect(screen.queryByText("Too salty")).not.toBeInTheDocument());
    expect(screen.getByText("Agreed")).toBeInTheDocument();
    expect(deletes).toEqual(["/api/messages/m1"]);
  });

  // A button inside a link is invalid HTML, and a tap on it would open the conversation too.
  it("the button is not inside the row's link", async () => {
    mockApi();
    render(<MessageList />);
    expect((await deleteButton("bo")).closest("a")).toBeNull();
  });

  it("keeps the row and says so when it fails", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    mockApi({ deleteStatus: 500 });
    render(<MessageList />);
    await userEvent.click(await deleteButton("bo"));
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1));
    expect(screen.getByText("Too salty")).toBeInTheDocument();
  });

  it("removes the row when the server says it is already gone (404), e.g. deleted in another tab", async () => {
    mockApi({ deleteStatus: 404 });
    render(<MessageList />);
    await userEvent.click(await deleteButton("bo"));
    await waitFor(() => expect(screen.queryByText("Too salty")).not.toBeInTheDocument());
    expect(toast.error).not.toHaveBeenCalled();
  });

  it("shows the empty text after the last one, but not while older ones can still be loaded", async () => {
    mockApi();
    const { unmount } = render(<MessageList />);
    await userEvent.click(await deleteButton("bo"));
    await userEvent.click(await deleteButton("al"));
    expect(await screen.findByText("No replies or tags yet")).toBeInTheDocument();
    unmount();
    mockApi({ older: true });
    render(<MessageList />);
    await userEvent.click(await deleteButton("bo"));
    await userEvent.click(await deleteButton("al"));
    await waitFor(() => expect(screen.queryByText("Agreed")).not.toBeInTheDocument());
    expect(screen.queryByText("No replies or tags yet")).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "Show older" }));
    expect(await screen.findByText("older")).toBeInTheDocument();
  });
});

describe("Clear all", () => {
  it("asks first, and says that older ones go too; Cancel deletes nothing", async () => {
    const deletes = mockApi();
    render(<MessageList />);
    const question = await askClearAll();
    expect(question.getByText(/older/i)).toBeInTheDocument();
    await userEvent.click(question.getByRole("button", { name: "Cancel" }));
    expect(screen.getByText("Too salty")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Clear all" })).toBeInTheDocument();
    expect(deletes).toEqual([]);
  });

  it("empties the list, 'Show older' included, and sends the time the list was loaded", async () => {
    const deletes = mockApi({ older: true });
    render(<MessageList />);
    await userEvent.click((await askClearAll()).getByRole("button", { name: "Confirm" }));
    expect(await screen.findByText("No replies or tags yet")).toBeInTheDocument();
    expect(screen.queryByRole("button")).not.toBeInTheDocument();
    expect(deletes).toEqual([`/api/messages?upTo=${encodeURIComponent(AS_OF)}`]);
  });

  it("sends the first page's time, also after 'Show older'", async () => {
    const deletes = mockApi({ older: true });
    render(<MessageList />);
    await userEvent.click(await screen.findByRole("button", { name: "Show older" }));
    await screen.findByText("older");
    await userEvent.click((await askClearAll()).getByRole("button", { name: "Confirm" }));
    await waitFor(() => expect(deletes).toEqual([`/api/messages?upTo=${encodeURIComponent(AS_OF)}`]));
  });

  // Otherwise the older page could arrive after the clear and show rows that no longer exist.
  it("can't be pressed while older ones are loading", async () => {
    let release = () => {};
    mockApi({ older: true, olderWait: new Promise((resolve) => (release = resolve)) });
    render(<MessageList />);
    await userEvent.click(await screen.findByRole("button", { name: "Show older" }));
    expect(screen.getByRole("button", { name: "Clear all" })).toBeDisabled();
    release();
    await screen.findByText("older");
    expect(screen.getByRole("button", { name: "Clear all" })).toBeEnabled();
  });

  it("keeps everything and says so when it fails", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    mockApi({ deleteStatus: 500 });
    render(<MessageList />);
    await userEvent.click((await askClearAll()).getByRole("button", { name: "Confirm" }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1));
    expect(screen.getByText("Too salty")).toBeInTheDocument();
  });
});
