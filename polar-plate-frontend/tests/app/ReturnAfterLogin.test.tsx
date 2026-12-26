import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import LoginPage from "@/app/login/page";
import RegisterPage from "@/app/register/page";
import withAuth from "@/components/shared/withAuth";

// Step 15, slice 1: someone who opens a shared profile while logged out comes back to it afterwards.
// One router object for all renders: withAuth's effect depends on it, like on Next's own stable router.
const router = vi.hoisted(() => ({ push: vi.fn(), replace: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));

const PROFILE = "/people/u-ann";
const LOGIN_FOR_PROFILE = `/login?next=${encodeURIComponent(PROFILE)}`;

/** Puts an address in the (fake) address bar. */
const visit = (address: string) => window.history.replaceState(null, "", address);

/** Fake server that answers every request with this status and body. */
function mockApi(status: number, body: object) {
  const fn = vi.fn(async (_url: string, _init?: RequestInit) => ({ ok: status < 400, status, json: async () => body }));
  vi.stubGlobal("fetch", fn);
  return fn;
}

/** A token with this expiry time. Only its middle part is read in the browser. */
const tokenExpiringAt = (seconds: number) => `x.${btoa(JSON.stringify({ exp: seconds }))}.x`;

/** Fills in and sends the login form. */
async function logIn() {
  render(<LoginPage />);
  await userEvent.type(screen.getByLabelText("Username or Email:"), "bob");
  await userEvent.type(screen.getByLabelText("Password:"), "password1");
  await userEvent.click(screen.getByRole("button", { name: "Login" }));
}

/** Fills in and sends the registration form. */
async function signUp() {
  render(<RegisterPage />);
  await userEvent.type(screen.getByLabelText("Username:"), "bob");
  await userEvent.type(screen.getByLabelText("Email:"), "bob@example.com");
  await userEvent.type(screen.getByLabelText("Password:"), "password1");
  await userEvent.type(screen.getByLabelText("Confirm Password:"), "password1");
  await userEvent.click(screen.getByRole("button", { name: "Register" }));
}

beforeEach(() => {
  localStorage.clear();
  router.push.mockClear();
  router.replace.mockClear();
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.clear();
  visit("/");
});

describe("a protected page", () => {
  const Page = withAuth(() => <p>secret</p>);

  // replace, not push: with push, Back would return to the protected page, which sends you to /login again.
  it.each([
    ["no token", null],
    ["an expired token", tokenExpiringAt(1)],
    ["a broken token", "nonsense"],
  ])("with %s, goes to /login and remembers the page", async (_what, token) => {
    if (token) localStorage.setItem("authToken", token);
    visit(PROFILE);
    render(<Page />);
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith(LOGIN_FOR_PROFILE));
    expect(router.push).not.toHaveBeenCalled();
    expect(screen.queryByText("secret")).not.toBeInTheDocument();
    expect(localStorage.getItem("authToken")).toBeNull();
  });

  it("shows itself to someone who is logged in", async () => {
    localStorage.setItem("authToken", tokenExpiringAt(Date.now() / 1000 + 3600));
    render(<Page />);
    expect(await screen.findByText("secret")).toBeInTheDocument();
    expect(router.replace).not.toHaveBeenCalled();
  });
});

describe("logging in", () => {
  it.each([
    ["returns to the remembered page", LOGIN_FOR_PROFILE, PROFILE],
    ["goes to the dashboard when no page was remembered", "/login", "/dashboard"],
    ["goes to the dashboard instead of another site", "/login?next=//evil.com", "/dashboard"],
  ])("%s", async (_what, address, destination) => {
    mockApi(200, { token: "tok" });
    visit(address);
    await logIn();
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith(destination));
    expect(localStorage.getItem("authToken")).toBe("tok");
  });

  it("stays on the page when the password is wrong", async () => {
    mockApi(401, { message: "Invalid credentials" });
    visit(LOGIN_FOR_PROFILE);
    await logIn();
    expect(await screen.findByText("Invalid credentials")).toBeInTheDocument();
    expect(router.replace).not.toHaveBeenCalled();
    expect(router.push).not.toHaveBeenCalled();
  });
});

describe("registering", () => {
  it.each([
    ["returns to the remembered page", `/register?next=${encodeURIComponent(PROFILE)}`, PROFILE],
    ["goes to the dashboard when no page was remembered", "/register", "/dashboard"],
    ["goes to the dashboard instead of another site", "/register?next=//evil.com", "/dashboard"],
  ])("logs you in and %s", async (_what, address, destination) => {
    const api = mockApi(201, { token: "tok" });
    visit(address);
    await signUp();
    await waitFor(() => expect(router.replace).toHaveBeenCalledWith(destination));
    expect(localStorage.getItem("authToken")).toBe("tok");
    expect(api).toHaveBeenCalledTimes(1); // the token comes with the registration, no second login request
  });

  it("doesn't log you in when the name is taken", async () => {
    mockApi(400, { message: "User already exists" });
    visit("/register");
    await signUp();
    expect(await screen.findByText("User already exists")).toBeInTheDocument();
    expect(localStorage.getItem("authToken")).toBeNull();
    expect(router.replace).not.toHaveBeenCalled();
  });
});

describe("switching between login and register", () => {
  it.each([
    ["login", LoginPage, "Register here", "/register"],
    ["register", RegisterPage, "Login here", "/login"],
  ])("the link on the %s page keeps the remembered page", async (page, Page, link, target) => {
    visit(`/${page}?next=${encodeURIComponent(PROFILE)}`);
    render(<Page />);
    await waitFor(() =>
      expect(screen.getByRole("link", { name: link })).toHaveAttribute("href", `${target}?next=${encodeURIComponent(PROFILE)}`),
    );
  });
});
