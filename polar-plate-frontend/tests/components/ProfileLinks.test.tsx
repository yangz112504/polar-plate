import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import FriendList from "@/components/profile/FriendList";
import UserBadge from "@/components/UserBadge";

// Step 11, slice 3: ways to reach a profile page. Links use the id, so they survive a rename.
vi.mock("next/navigation", () => ({ usePathname: () => "/dashboard" }));

beforeEach(() => localStorage.setItem("authToken", "t"));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe("links to profiles", () => {
  it("the account menu starts with your own profile", async () => {
    vi.stubGlobal("fetch", async () => ({ ok: true, status: 200, json: async () => ({ user: { id: "u-ann", username: "ann" }, count: 0 }) }));
    render(<UserBadge onLogout={() => {}} />);
    await screen.findByText("A");
    await userEvent.click(screen.getByRole("button", { name: "Account menu" }));
    expect(screen.getAllByRole("link")[0]).toHaveTextContent("Profile");
    expect(screen.getByRole("link", { name: "Profile" })).toHaveAttribute("href", "/people/u-ann");
  });

  it("names on the Friends page open that person's profile", async () => {
    const lists = { friends: [{ id: "u-cat", username: "cat" }], incoming: [{ id: "u-ben", username: "ben" }], outgoing: [] };
    vi.stubGlobal("fetch", async () => ({ ok: true, status: 200, json: async () => lists }));
    render(<FriendList />);
    expect(await screen.findByRole("link", { name: "cat" })).toHaveAttribute("href", "/people/u-cat");
    expect(screen.getByRole("link", { name: "ben" })).toHaveAttribute("href", "/people/u-ben");
  });
});
