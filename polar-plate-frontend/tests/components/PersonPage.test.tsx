import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import PersonPage from "@/app/people/[userId]/page";

// Step 12, slice 1: the page around the profile. The username is the title now, so "Profile" must be gone.
vi.mock("react-toastify", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
// The login check is not what this tests; without this it would reject the fake token and show nothing.
vi.mock("@/components/withAuth", () => ({ default: <T,>(page: T) => page }));
vi.mock("next/navigation", () => ({
  useParams: () => ({ userId: "u-ann" }),
  usePathname: () => "/people/u-ann",
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
}));

/** Fake server: a stranger's profile, the logged-in user, and nothing unread. */
function mockApi() {
  vi.stubGlobal("fetch", async (url: string) => {
    const body = url.endsWith("/profile")
      ? { user: { id: "u-ann", username: "ann", bio: null }, friendCount: 2, ratingCount: 68, relation: "none", streak: null }
      : url.endsWith("/users/me")
        ? { user: { id: "u-me", username: "me", email: "me@example.com", bio: null } }
        : { count: 0 };
    return { ok: true, status: 200, json: async () => body };
  });
}

beforeEach(() => {
  localStorage.setItem("authToken", "t");
  mockApi();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.clear();
});

it("has the username as its only main heading, with no 'Profile' title, and a plain Back button", async () => {
  render(<PersonPage />);
  expect(await screen.findByRole("heading", { level: 1, name: "ann" })).toBeInTheDocument();
  expect(screen.getAllByRole("heading", { level: 1 })).toHaveLength(1);
  expect(screen.queryByRole("heading", { name: "Profile" })).not.toBeInTheDocument();
  expect(screen.getByRole("button", { name: "Back" })).toBeInTheDocument();
  expect(screen.queryByText(/back to the menu/i)).not.toBeInTheDocument();
});
