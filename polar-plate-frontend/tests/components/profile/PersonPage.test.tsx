import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import PersonPage from "@/app/people/[userId]/page";

// Step 12, slice 1: the page around the profile. The username is the title now, so "Profile" must be gone.
vi.mock("react-toastify", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
// The login check is not what this tests; without this it would reject the fake token and show nothing.
vi.mock("@/components/shared/withAuth", () => ({ default: <T,>(page: T) => page }));
vi.mock("next/navigation", () => ({
  useParams: () => ({ userId: "u-ann" }),
  usePathname: () => "/people/u-ann",
  useRouter: () => ({ replace: vi.fn(), push: vi.fn() }),
}));

/**
 * Fake server: a stranger's profile, the logged-in user, and nothing unread.
 * @param profileAnswer "missing" answers the profile with 404; "never" leaves it loading.
 */
function mockApi(profileAnswer: "ok" | "missing" | "never" = "ok") {
  vi.stubGlobal("fetch", async (url: string) => {
    if (url.endsWith("/profile") && profileAnswer === "never") return new Promise(() => {});
    if (url.endsWith("/profile") && profileAnswer === "missing") return { ok: false, status: 404, json: async () => ({ message: "User not found" }) };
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

// Plan.md item 10: on phones Back shares a line with the username. That line only exists once the profile has
// loaded, so make sure Back is there without it too. (Where things sit is checked in a real browser: jsdom has no layout.)
it("has exactly one Back button while loading and when the profile doesn't exist", async () => {
  for (const [answer, message] of [["never", "Loading profile..."], ["missing", "This profile doesn't exist."]] as const) {
    mockApi(answer);
    const { unmount } = render(<PersonPage />);
    expect(await screen.findByText(message)).toBeInTheDocument();
    expect(screen.getAllByRole("button", { name: "Back" })).toHaveLength(1);
    unmount();
  }
});

// Keyboard and screen-reader users should reach things in the order they are seen: Back on the left, then the name.
it("has Back before the username, exactly once", async () => {
  render(<PersonPage />);
  const name = await screen.findByRole("heading", { level: 1 });
  const back = screen.getAllByRole("button", { name: "Back" });
  expect(back).toHaveLength(1);
  expect(back[0].compareDocumentPosition(name) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
});
