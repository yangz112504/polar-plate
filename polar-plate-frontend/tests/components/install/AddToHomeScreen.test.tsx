import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import InstallProvider from "@/components/install/InstallProvider";
import UserBadge from "@/components/shared/UserBadge";

vi.mock("next/navigation", () => ({ usePathname: () => "/dashboard" }));

const IPHONE = "Mozilla/5.0 (iPhone; CPU iPhone OS 18_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Mobile/15E148 Safari/604.1";
const ANDROID = "Mozilla/5.0 (Linux; Android 10; K) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Mobile Safari/537.36";
const MAC = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0.0.0 Safari/537.36";

/**
 * Pretends to be a device.
 * @param userAgent How the browser introduces itself.
 * @param installed True when the page runs inside the installed app instead of a browser tab.
 */
function useDevice(userAgent: string, installed = false) {
  Object.defineProperty(navigator, "userAgent", { value: userAgent, configurable: true });
  vi.stubGlobal("matchMedia", (query: string) => ({
    matches: installed && query === "(display-mode: standalone)",
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
}

/**
 * Sends the event with which Chrome says that installing is possible.
 * @returns The event; its `prompt` records whether the real install prompt was opened.
 */
function chromeOffersInstall() {
  const event = Object.assign(new Event("beforeinstallprompt", { cancelable: true }), {
    prompt: vi.fn(async () => ({ outcome: "dismissed" })),
  });
  act(() => void window.dispatchEvent(event));
  return event;
}

const renderApp = () => render(<InstallProvider><UserBadge onLogout={() => {}} /></InstallProvider>);
const openMenu = () => userEvent.click(screen.getByRole("button", { name: /account menu/i }));
const item = () => screen.getByRole("button", { name: "Add to Home Screen" });
const queryItem = () => screen.queryByRole("button", { name: "Add to Home Screen" });

beforeEach(() => {
  localStorage.setItem("authToken", "tok123");
  vi.stubGlobal("fetch", vi.fn(async () => ({
    ok: true, status: 200, json: async () => ({ user: { id: "1", username: "zai" }, count: 0 }),
  })));
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  Reflect.deleteProperty(navigator, "userAgent"); // back to the test browser's own
  localStorage.clear();
});

describe("Add to Home Screen: who sees it", () => {
  it.each([["an iPhone", IPHONE], ["an Android phone", ANDROID]])("is just above Log out on %s", async (_name, userAgent) => {
    useDevice(userAgent);
    renderApp();
    await openMenu();
    const buttons = within(screen.getByTestId("user-menu")).getAllByRole("button");
    expect(buttons.map((b) => b.textContent)).toEqual(["Add to Home Screen", "Log out"]);
  });

  it("is not shown on a computer", async () => {
    useDevice(MAC);
    renderApp();
    await openMenu();
    expect(queryItem()).toBeNull();
  });

  it("is not shown inside the installed app", async () => {
    useDevice(IPHONE, true);
    renderApp();
    await openMenu();
    expect(queryItem()).toBeNull();
  });

  it("disappears once the app was installed", async () => {
    useDevice(ANDROID);
    renderApp();
    await openMenu();
    expect(item()).toBeInTheDocument();
    act(() => void window.dispatchEvent(new Event("appinstalled")));
    expect(queryItem()).toBeNull();
  });
});

describe("Add to Home Screen: on Android", () => {
  it("opens the phone's own install prompt, and no steps", async () => {
    useDevice(ANDROID);
    renderApp();
    const event = chromeOffersInstall();
    await openMenu();
    await userEvent.click(item());
    expect(event.prompt).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("dialog")).toBeNull();
  });

  it("keeps Chrome from showing its own banner, so our button is the one invitation", () => {
    useDevice(ANDROID);
    renderApp();
    expect(chromeOffersInstall().defaultPrevented).toBe(true);
  });

  it("shows written steps when the browser offers no prompt", async () => {
    useDevice(ANDROID);
    renderApp();
    await openMenu();
    await userEvent.click(item());
    expect(screen.getByRole("dialog", { name: "Add to Home Screen" })).toHaveTextContent(/browser's menu/i);
  });

  it("shows the steps the second time, because Chrome allows each prompt only once", async () => {
    useDevice(ANDROID);
    renderApp();
    const event = chromeOffersInstall();
    await openMenu();
    await userEvent.click(item());
    await openMenu();
    await userEvent.click(item());
    expect(event.prompt).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("dialog", { name: "Add to Home Screen" })).toBeInTheDocument();
  });

  it("shows the steps when the prompt fails, so a tap never does nothing", async () => {
    useDevice(ANDROID);
    vi.spyOn(console, "error").mockImplementation(() => {}); // the failure is also logged, on purpose
    renderApp();
    chromeOffersInstall().prompt.mockRejectedValue(new Error("not allowed"));
    await openMenu();
    await userEvent.click(item());
    expect(await screen.findByRole("dialog", { name: "Add to Home Screen" })).toBeInTheDocument();
  });
});

describe("Add to Home Screen: on an iPhone", () => {
  it("closes the menu and shows Apple's steps in order", async () => {
    useDevice(IPHONE);
    renderApp();
    await openMenu();
    await userEvent.click(item());
    expect(screen.queryByTestId("user-menu")).toBeNull();
    const steps = within(screen.getByRole("dialog", { name: "Add to Home Screen" })).getAllByRole("listitem");
    expect(steps[0]).toHaveTextContent(/share/i);
    expect(steps[1]).toHaveTextContent(/add to home screen/i);
  });

  it("says what to do inside another app's browser, where installing is often impossible", async () => {
    useDevice(IPHONE);
    renderApp();
    await openMenu();
    await userEvent.click(item());
    expect(screen.getByRole("dialog")).toHaveTextContent(/open this site in Safari/i);
  });

  it("closes the steps with the X", async () => {
    useDevice(IPHONE);
    renderApp();
    await openMenu();
    await userEvent.click(item());
    await userEvent.click(screen.getByRole("button", { name: "Close steps" }));
    await waitFor(() => expect(screen.queryByRole("dialog")).toBeNull());
  });
});
