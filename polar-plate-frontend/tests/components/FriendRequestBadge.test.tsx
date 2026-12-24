import { act, cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import UserBadge from "@/components/UserBadge";

// Step 11, slice 2: friend requests share the account button's dot with unread messages.
vi.mock("next/navigation", () => ({ usePathname: () => "/dashboard" }));

/** Mocks fetch; the numbers are read on every request, so a test can change them over time. */
function mockApi(n: { messages: number | "fail"; requests: number | "fail" }) {
  vi.stubGlobal("fetch", async (url: string) => {
    const answer = (count: number | "fail") =>
      count === "fail" ? { ok: false, status: 500, json: async () => ({}) } : { ok: true, status: 200, json: async () => ({ count }) };
    if (url.endsWith("/api/messages/unread-count")) return answer(n.messages);
    if (url.endsWith("/api/friends/requests/count")) return answer(n.requests);
    return { ok: true, status: 200, json: async () => ({ user: { id: "u1", username: "ann" } }) };
  });
}
const trigger = (name: string) => screen.findByRole("button", { name });

beforeEach(() => localStorage.setItem("authToken", "t"));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  localStorage.clear();
});

describe("friend requests in the account menu", () => {
  it("shows the dot for a request alone, and the number next to Friends only", async () => {
    mockApi({ messages: 0, requests: 1 });
    render(<UserBadge onLogout={() => {}} />);
    await userEvent.click(await trigger("Account menu, 1 friend request"));
    expect(screen.getByTestId("unread-dot")).toBeInTheDocument();
    const link = screen.getByRole("link", { name: /^Friends/ });
    expect(link).toHaveAttribute("href", "/profile/friends");
    expect(link).toHaveTextContent("1");
    expect(screen.getByRole("link", { name: "Messages" })).toBeInTheDocument();
  });

  it("names both when there are messages and requests", async () => {
    mockApi({ messages: 3, requests: 2 });
    render(<UserBadge onLogout={() => {}} />);
    expect(await trigger("Account menu, 3 unread messages, 2 friend requests")).toBeInTheDocument();
  });

  it("checks again when the page says something changed, and when the user comes back to the tab", async () => {
    const n = { messages: 0, requests: 2 };
    mockApi(n);
    const { rerender } = render(<UserBadge onLogout={() => {}} refreshKey={0} />);
    await trigger("Account menu, 2 friend requests");
    n.requests = 1;
    rerender(<UserBadge onLogout={() => {}} refreshKey={1} />);
    await trigger("Account menu, 1 friend request");
    n.requests = 0;
    act(() => void window.dispatchEvent(new Event("focus")));
    expect(await trigger("Account menu")).toBeInTheDocument();
    expect(screen.queryByTestId("unread-dot")).not.toBeInTheDocument();
  });

  it("one failed count does not hide the other", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    mockApi({ messages: "fail", requests: 1 });
    render(<UserBadge onLogout={() => {}} />);
    expect(await trigger("Account menu, 1 friend request")).toBeInTheDocument();
  });
});
