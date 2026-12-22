import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import UserBadge from "@/components/UserBadge";

// Step 10, slice 4: the account menu's Messages link and unread count. The count is checked on page load, on
// returning to the tab, and when the page says a message was read (refreshKey).
vi.mock("next/navigation", () => ({ usePathname: () => "/dashboard" }));

/** Mocks fetch; `unread` is asked on every count request, so tests can change the number over time. */
function mockApi(unread: () => number | "fail") {
  const counts = vi.fn();
  vi.stubGlobal("fetch", async (url: string) => {
    if (!url.endsWith("/api/messages/unread-count")) return { ok: true, status: 200, json: async () => ({ user: { id: "u1", username: "ann" } }) };
    counts();
    const n = unread();
    return n === "fail" ? { ok: false, status: 500, json: async () => ({ message: "boom" }) } : { ok: true, status: 200, json: async () => ({ count: n }) };
  });
  return counts;
}
const trigger = (name: string | RegExp) => screen.findByRole("button", { name });

beforeEach(() => localStorage.setItem("authToken", "t"));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  localStorage.clear();
});

describe("unread messages in the account menu", () => {
  it("shows a dot on the circle, says the number to screen readers, and lists Messages above History", async () => {
    mockApi(() => 3);
    render(<UserBadge onLogout={() => {}} />);
    await userEvent.click(await trigger("Account menu, 3 unread messages"));
    expect(screen.getByTestId("unread-dot")).toBeInTheDocument();
    const link = screen.getByRole("link", { name: /^Messages/ });
    expect(link).toHaveAttribute("href", "/profile/messages");
    expect(link).toHaveTextContent("3");
    const history = screen.getByRole("link", { name: "History" });
    expect(link.compareDocumentPosition(history) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });

  it("with nothing unread there is no dot and no number", async () => {
    const counts = mockApi(() => 0);
    render(<UserBadge onLogout={() => {}} />);
    await waitFor(() => expect(counts).toHaveBeenCalled());
    await userEvent.click(await trigger("Account menu"));
    expect(screen.queryByTestId("unread-dot")).not.toBeInTheDocument();
    expect(screen.getByRole("link", { name: "Messages" })).toBeInTheDocument();
  });

  it("uses the singular for one, and 99+ above 99", async () => {
    let n = 1;
    mockApi(() => n);
    const { rerender } = render(<UserBadge onLogout={() => {}} refreshKey={0} />);
    await trigger("Account menu, 1 unread message");
    n = 120;
    rerender(<UserBadge onLogout={() => {}} refreshKey={1} />);
    await userEvent.click(await trigger("Account menu, 120 unread messages"));
    expect(screen.getByRole("link", { name: /^Messages/ })).toHaveTextContent("99+");
  });

  it("checks again when the user comes back to the tab", async () => {
    let n = 0;
    mockApi(() => n);
    render(<UserBadge onLogout={() => {}} />);
    await trigger("Account menu");
    n = 2;
    act(() => void window.dispatchEvent(new Event("focus")));
    expect(await trigger("Account menu, 2 unread messages")).toBeInTheDocument();
  });

  it("a failed check keeps the last number, and logging out still works", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    let n: number | "fail" = 2;
    const counts = mockApi(() => n);
    const onLogout = vi.fn();
    render(<UserBadge onLogout={onLogout} />);
    await trigger("Account menu, 2 unread messages");
    n = "fail";
    act(() => void window.dispatchEvent(new Event("focus")));
    await waitFor(() => expect(counts).toHaveBeenCalledTimes(2));
    await userEvent.click(await trigger("Account menu, 2 unread messages"));
    await userEvent.click(screen.getByRole("button", { name: "Log out" }));
    expect(onLogout).toHaveBeenCalled();
  });
});
