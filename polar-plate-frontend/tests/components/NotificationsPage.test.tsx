import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "react-toastify";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import ConversationPage from "@/app/profile/notifications/[messageId]/page";
import NotificationsPage from "@/app/profile/notifications/page";

// Step 12, slice 5: "Messages" becomes "Notifications", with friend requests on top. MessageList.test.tsx
// covers the rows for replies and tags; these tests check the page and the requests.
vi.mock("react-toastify", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
// The login check is not what this tests; without this it would reject the fake token and show nothing.
vi.mock("@/components/withAuth", () => ({ default: <T,>(page: T) => page }));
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

/** Fake server that remembers answered requests. `fail` lists the paths (or methods) that answer 500. */
function mockApi(opts: { incoming?: object[]; messages?: object[]; fail?: string[] } = {}) {
  let incoming = (opts.incoming ?? [BEN, CAT]) as { id: string }[];
  const messages = opts.messages ?? [MESSAGE];
  const calls: string[] = [];
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    const path = new URL(url, "http://x").pathname.replace(/^.*(?=\/api\/)/, "");
    const method = init?.method ?? "GET";
    calls.push(`${method} ${path}`);
    const answer = (body: object, status = 200) => ({ ok: status < 400, status, json: async () => body });
    if (opts.fail?.includes(path) || opts.fail?.includes(method)) return answer({ message: "boom" }, 500);
    if (method !== "GET") {
      incoming = incoming.filter((p) => !path.includes(p.id));
      return answer({ relation: method === "DELETE" ? "none" : "friends" });
    }
    if (path === "/api/friends/requests/count") return answer({ count: incoming.length });
    if (path === "/api/messages/unread-count") return answer({ count: 0 });
    // Friends and sent requests are in the answer too, and must not show up on this page.
    if (path === "/api/friends") return answer({ friends: [{ id: "u-fay", username: "fay" }], incoming, outgoing: [{ id: "u-oli", username: "oli" }] });
    if (path === "/api/messages") return answer({ messages });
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
    const calls = mockApi();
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

describe("Conversation page", () => {
  it("Back goes to Notifications when there is no previous page", async () => {
    vi.spyOn(window.History.prototype, "length", "get").mockReturnValue(1);
    mockApi();
    render(<ConversationPage />);
    await userEvent.click(screen.getByRole("button", { name: "Back" }));
    expect(router.push).toHaveBeenCalledWith("/profile/notifications");
  });
});
