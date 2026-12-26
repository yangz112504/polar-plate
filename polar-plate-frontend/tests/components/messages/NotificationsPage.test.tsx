import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "react-toastify";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ConversationPage from "@/app/profile/notifications/[messageId]/page";
import NotificationsPage from "@/app/profile/notifications/page";

// Step 12, slice 5: "Messages" becomes "Notifications", with friend requests on top. MessageList.test.tsx
// covers the rows for replies and tags; these tests check the page and the requests.
vi.mock("react-toastify", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
// The login check is not what this tests; without this it would reject the fake token and show nothing.
vi.mock("@/components/shared/withAuth", () => ({ default: <T,>(page: T) => page }));
const router = vi.hoisted(() => ({ replace: vi.fn(), push: vi.fn(), back: vi.fn() }));
vi.mock("next/navigation", () => ({
  useParams: () => ({ messageId: "m1" }),
  usePathname: () => "/profile/notifications",
  useRouter: () => router,
}));

const BEN = { id: "u-ben", username: "ben" };
const CAT = { id: "u-cat", username: "cat" };
const MESSAGE = {
  id: "m1", kind: "reply", createdAt: new Date(Date.now() - 300_000).toISOString(), read: false, body: "Too salty @ann",
  from: { id: "u-bo", username: "bo" }, meal: { date: "2026-11-12", hall: "Thorne", meal: "Lunch" },
};

const SEEN = "/api/notifications/seen";
/** When the fake server read each list. The requests are the earlier one. */
const FRIENDS_AS_OF = "2026-12-24T12:00:00.000Z";
const MESSAGES_AS_OF = "2026-12-24T12:00:05.000Z";

/**
 * Fake server that remembers answered requests, and that everything was seen (then both counts are 0).
 * @param opts.unread The number of unread replies and tags; 0 by default.
 * @param opts.fail The paths (or methods) that answer 500.
 * @param opts.messagesWait The list of replies and tags is only answered once this resolves.
 * @returns The requests made, e.g. "GET /api/friends"; for "seen" with the time that was sent.
 */
function mockApi(opts: { incoming?: object[]; messages?: object[]; unread?: number; fail?: string[]; messagesWait?: Promise<void> } = {}) {
  let seen = false;
  let incoming = (opts.incoming ?? [BEN, CAT]) as { id: string }[];
  const messages = opts.messages ?? [MESSAGE];
  const calls: string[] = [];
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    const path = new URL(url, "http://x").pathname.replace(/^.*(?=\/api\/)/, "");
    const method = init?.method ?? "GET";
    calls.push(path === SEEN ? `${method} ${path} ${JSON.parse(String(init?.body)).upTo}` : `${method} ${path}`);
    const answer = (body: object, status = 200) => ({ ok: status < 400, status, json: async () => body });
    if (opts.fail?.includes(path) || opts.fail?.includes(method)) return answer({ message: "boom" }, 500);
    if (path === SEEN) {
      seen = true;
      return answer({}, 204);
    }
    if (method !== "GET") {
      incoming = incoming.filter((p) => !path.includes(p.id));
      return answer({ relation: method === "DELETE" ? "none" : "friends" });
    }
    if (path === "/api/friends/requests/count") return answer({ count: seen ? 0 : incoming.length });
    if (path === "/api/messages/unread-count") return answer({ count: seen ? 0 : (opts.unread ?? 0) });
    // Friends and sent requests are in the answer too, and must not show up on this page.
    if (path === "/api/friends") return answer({ friends: [{ id: "u-fay", username: "fay" }], incoming, outgoing: [{ id: "u-oli", username: "oli" }], asOf: FRIENDS_AS_OF });
    if (path === "/api/messages") {
      await opts.messagesWait;
      return answer({ messages, asOf: MESSAGES_AS_OF });
    }
    if (path === "/api/users/me") return answer({ user: { id: "u-ann", username: "ann" } });
    return answer({ message: "not found" }, 404);
  });
  return calls;
}
const requests = () => screen.findByRole("region", { name: /^Friend requests/ });

beforeEach(() => localStorage.setItem("authToken", "t"));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.clearAllMocks();
  localStorage.clear();
});

describe("Notifications page", () => {
  it("is titled 'Notifications', with friend requests above the replies and tags", async () => {
    mockApi();
    render(<NotificationsPage />);
    expect(screen.getByRole("heading", { level: 1, name: "Notifications" })).toBeInTheDocument();
    const section = await requests();
    const reply = await screen.findByText("Too salty @ann");
    expect(section.compareDocumentPosition(reply) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("lists who asked you, linking to their profile, and nobody else", async () => {
    mockApi();
    render(<NotificationsPage />);
    const section = within(await requests());
    expect(section.getAllByRole("link").map((a) => a.getAttribute("href"))).toEqual(["/people/u-ben", "/people/u-cat"]);
    expect(screen.queryByText("fay")).not.toBeInTheDocument();
    expect(screen.queryByText("oli")).not.toBeInTheDocument();
  });

  it.each([
    ["Accept ben", "PUT /api/friends/u-ben/accept"],
    ["Decline ben", "DELETE /api/friends/u-ben"],
  ])("'%s' sends the answer, removes the row and lowers the number on the account button", async (name, call) => {
    // Since Step 13 a fully loaded page has no number left to lower, so here one list fails and keeps it lit.
    vi.spyOn(console, "error").mockImplementation(() => {});
    const calls = mockApi({ fail: ["/api/messages"] });
    render(<NotificationsPage />);
    expect(await screen.findByRole("button", { name: "Account menu, 2 notifications" })).toBeInTheDocument();
    await userEvent.click(await screen.findByRole("button", { name }));
    await waitFor(() => expect(screen.queryByRole("link", { name: "ben" })).not.toBeInTheDocument());
    expect(calls).toContain(call);
    expect(screen.getByRole("link", { name: "cat" })).toBeInTheDocument();
    expect(await screen.findByRole("button", { name: "Account menu, 1 notification" })).toBeInTheDocument();
  });

  it("keeps the request and shows an error when answering fails", async () => {
    mockApi({ fail: ["PUT"] });
    render(<NotificationsPage />);
    await userEvent.click(await screen.findByRole("button", { name: "Accept ben" }));
    await waitFor(() => expect(toast.error).toHaveBeenCalledTimes(1));
    expect(screen.getByRole("link", { name: "ben" })).toBeInTheDocument();
  });

  it("leaves the requests section out when there are none, also after the last one was answered", async () => {
    mockApi({ incoming: [] });
    const { unmount } = render(<NotificationsPage />);
    await screen.findByText("Too salty @ann");
    expect(screen.queryByRole("region", { name: /^Friend requests/ })).not.toBeInTheDocument();
    unmount();
    mockApi({ incoming: [BEN] });
    render(<NotificationsPage />);
    await userEvent.click(await screen.findByRole("button", { name: "Accept ben" }));
    await waitFor(() => expect(screen.queryByRole("region", { name: /^Friend requests/ })).not.toBeInTheDocument());
  });

  it("one part failing does not hide the other", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    mockApi({ fail: ["/api/friends"] });
    const { unmount } = render(<NotificationsPage />);
    expect(await screen.findByText("Couldn't load your friend requests.")).toBeInTheDocument();
    expect(await screen.findByText("Too salty @ann")).toBeInTheDocument();
    unmount();
    mockApi({ fail: ["/api/messages"] });
    render(<NotificationsPage />);
    expect(await screen.findByText("Couldn't load your replies and tags.")).toBeInTheDocument();
    expect(await screen.findByRole("button", { name: "Accept ben" })).toBeInTheDocument();
  });
});

// Step 13 (SystemDesign.md #45): opening the page clears the number.
describe("Notifications page: clearing the number", () => {
  const seenCalls = (calls: string[]) => calls.filter((c) => c.includes(SEEN));
  /** Lets every pending request and re-render finish, before checking that something did NOT happen. */
  const settle = () => act(() => new Promise((resolve) => setTimeout(resolve, 50)));

  it("waits for both lists, sends the earlier of their times once, and the number disappears", async () => {
    let release = () => {};
    const calls = mockApi({ unread: 1, messagesWait: new Promise((resolve) => (release = resolve)) });
    render(<NotificationsPage />);
    expect(await screen.findByRole("button", { name: "Account menu, 3 notifications" })).toBeInTheDocument();
    await requests();
    await settle();
    expect(seenCalls(calls)).toEqual([]);
    release();
    expect(await screen.findByRole("button", { name: "Account menu" })).toBeInTheDocument();
    await settle();
    expect(seenCalls(calls)).toEqual([`PUT ${SEEN} ${FRIENDS_AS_OF}`]);
  });

  it("keeps the requests and the 'Unread' look until you leave the page", async () => {
    const calls = mockApi({ unread: 1 });
    render(<NotificationsPage />);
    await waitFor(() => expect(seenCalls(calls)).toHaveLength(1));
    await settle();
    expect(screen.getByText("Unread")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Accept ben" })).toBeInTheDocument();
  });

  it("also clears with both lists empty", async () => {
    const calls = mockApi({ incoming: [], messages: [] });
    render(<NotificationsPage />);
    await waitFor(() => expect(seenCalls(calls)).toHaveLength(1));
  });

  it.each(["/api/friends", "/api/messages"])("clears nothing when %s fails to load", async (path) => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const calls = mockApi({ unread: 1, fail: [path] });
    render(<NotificationsPage />);
    expect(await screen.findByText(/^Couldn't load your/)).toBeInTheDocument();
    await settle();
    expect(seenCalls(calls)).toEqual([]);
    expect(screen.getByRole("button", { name: "Account menu, 3 notifications" })).toBeInTheDocument();
  });

  it("keeps the number, without an error message, when 'seen' can't be saved", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const calls = mockApi({ unread: 1, fail: [SEEN] });
    render(<NotificationsPage />);
    await waitFor(() => expect(seenCalls(calls)).toHaveLength(1));
    await settle();
    expect(screen.getByRole("button", { name: "Account menu, 3 notifications" })).toBeInTheDocument();
    expect(toast.error).not.toHaveBeenCalled();
  });
});

describe("Conversation page", () => {
  it("Back goes to Notifications when there is no previous page", async () => {
    vi.spyOn(window.History.prototype, "length", "get").mockReturnValue(1);
    mockApi();
    render(<ConversationPage />);
    await userEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(router.push).toHaveBeenCalledWith("/profile/notifications");
  });
});
