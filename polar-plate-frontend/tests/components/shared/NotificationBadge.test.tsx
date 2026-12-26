import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import UserBadge from "@/components/shared/UserBadge";

// Step 12, slice 6: one number for everything waiting (friend requests + unread replies and tags). Replaces
// UnreadBadge.test.tsx and FriendRequestBadge.test.tsx, which expected two numbers.
vi.mock("next/navigation", () => ({ usePathname: () => "/dashboard" }));

type Counts = { messages: number | "fail"; requests: number | "fail" };
/** Mocks fetch; the numbers are read on every request, so a test can change them over time. */
function mockApi(n: Counts) {
  const counted = vi.fn();
  vi.stubGlobal("fetch", async (url: string) => {
    const answer = (count: number | "fail") => {
      counted();
      return count === "fail" ? { ok: false, status: 500, json: async () => ({}) } : { ok: true, status: 200, json: async () => ({ count }) };
    };
    if (url.endsWith("/api/messages/unread-count")) return answer(n.messages);
    if (url.endsWith("/api/friends/requests/count")) return answer(n.requests);
    return { ok: true, status: 200, json: async () => ({ user: { id: "u1", username: "ann" } }) };
  });
  return counted;
}
const trigger = (name: string) => screen.findByRole("button", { name });

beforeEach(() => localStorage.setItem("authToken", "t"));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  localStorage.clear();
});

describe("the notification number in the account menu", () => {
  it("adds requests and unread messages: a dot on the circle, one number next to Notifications", async () => {
    mockApi({ messages: 3, requests: 2 });
    render(<UserBadge onLogout={() => {}} />);
    await userEvent.click(await trigger("Account menu, 5 notifications"));
    expect(screen.getByTestId("unread-dot")).toBeInTheDocument();
    const link = screen.getByRole("link", { name: /^Notifications/ });
    expect(link).toHaveAttribute("href", "/profile/notifications");
    expect(link).toHaveTextContent("5");
  });

  it("with nothing waiting there is no dot and no number", async () => {
    const counted = mockApi({ messages: 0, requests: 0 });
    render(<UserBadge onLogout={() => {}} />);
    await waitFor(() => expect(counted).toHaveBeenCalledTimes(2));
    await userEvent.click(await trigger("Account menu"));
    expect(screen.queryByTestId("unread-dot")).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Notifications" })).toBeInTheDocument();
  });

  it("uses the singular for one, and shows 99+ when the sum is above 99", async () => {
    const n: Counts = { messages: 0, requests: 1 };
    mockApi(n);
    const { rerender } = render(<UserBadge onLogout={() => {}} refreshKey={0} />);
    await trigger("Account menu, 1 notification");
    Object.assign(n, { messages: 60, requests: 60 });
    rerender(<UserBadge onLogout={() => {}} refreshKey={1} />);
    await userEvent.click(await trigger("Account menu, 120 notifications"));
    expect(screen.getByRole("link", { name: /^Notifications/ })).toHaveTextContent("99+");
  });

  it("checks again when the user comes back to the tab", async () => {
    const n: Counts = { messages: 0, requests: 2 };
    mockApi(n);
    render(<UserBadge onLogout={() => {}} />);
    await trigger("Account menu, 2 notifications");
    n.requests = 0;
    act(() => void window.dispatchEvent(new Event("focus")));
    expect(await trigger("Account menu")).toBeInTheDocument();
  });

  it("one failed count does not hide the other, and logging out still works", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    mockApi({ messages: "fail", requests: 1 });
    const onLogout = vi.fn();
    render(<UserBadge onLogout={onLogout} />);
    await userEvent.click(await trigger("Account menu, 1 notification"));
    await userEvent.click(screen.getByRole("button", { name: "Log out" }));
    expect(onLogout).toHaveBeenCalled();
  });

  it("a failed check keeps the last number", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const n: Counts = { messages: 2, requests: 0 };
    const counted = mockApi(n);
    render(<UserBadge onLogout={() => {}} />);
    await trigger("Account menu, 2 notifications");
    n.messages = "fail";
    act(() => void window.dispatchEvent(new Event("focus")));
    await waitFor(() => expect(counted).toHaveBeenCalledTimes(4));
    expect(await trigger("Account menu, 2 notifications")).toBeInTheDocument();
  });
});
