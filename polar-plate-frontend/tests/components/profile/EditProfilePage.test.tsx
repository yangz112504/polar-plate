import { cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import EditProfilePage from "@/app/profile/settings/page";

// Step 12, slice 2: Settings becomes "Edit profile", reached from your own profile. The three forms have
// tests of their own; these check the page around them.
vi.mock("react-toastify", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
// The login check is not what this tests; without this it would reject the fake token and show nothing.
vi.mock("@/components/shared/withAuth", () => ({ default: <T,>(page: T) => page }));
vi.mock("next/navigation", () => ({
  usePathname: () => "/profile/settings",
  useRouter: () => ({ replace: vi.fn(), push: vi.fn(), back: vi.fn() }),
}));

/** Fake server: the logged-in user (or a failure) and nothing unread. */
function mockApi(meStatus = 200) {
  vi.stubGlobal("fetch", async (url: string) => {
    if (!url.endsWith("/users/me")) return { ok: true, status: 200, json: async () => ({ count: 0 }) };
    const user = { id: "u-ann", username: "ann", email: "ann@example.com", bio: "Brunch loyalist." };
    return { ok: meStatus === 200, status: meStatus, json: async () => (meStatus === 200 ? { user } : { message: "boom" }) };
  });
}

beforeEach(() => localStorage.setItem("authToken", "t"));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  localStorage.clear();
});

describe("Edit profile page", () => {
  it("is titled 'Edit profile', not 'Settings', and has a Back button", async () => {
    mockApi();
    render(<EditProfilePage />);
    expect(await screen.findByRole("heading", { level: 1, name: "Edit profile" })).toBeInTheDocument();
    expect(screen.queryByRole("heading", { name: "Settings" })).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Back" })).toBeInTheDocument();
  });

  it("lists Bio, then Username, then Password", async () => {
    mockApi();
    render(<EditProfilePage />);
    await screen.findByRole("heading", { level: 2, name: "Bio" });
    expect(screen.getAllByRole("heading", { level: 2 }).map((h) => h.textContent)).toEqual(["Bio", "Username", "Password"]);
  });

  it("starts with the saved bio filled in", async () => {
    mockApi();
    render(<EditProfilePage />);
    expect(await screen.findByDisplayValue("Brunch loyalist.")).toBeInTheDocument();
  });

  // An empty bio box after a failed load would invite the user to overwrite the bio they already have.
  it("shows an error and no forms when the account can't be loaded", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    mockApi(500);
    render(<EditProfilePage />);
    expect(await screen.findByRole("alert")).toHaveTextContent(/couldn't load your account/i);
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
  });
});
