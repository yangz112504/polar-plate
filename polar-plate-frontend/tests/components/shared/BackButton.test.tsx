import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import BackButton from "@/components/shared/BackButton";

// Step 12: a plain "Back" that returns to the page you came from. The logo already leads to the menu.
const router = vi.hoisted(() => ({ back: vi.fn(), push: vi.fn() }));
vi.mock("next/navigation", () => ({ useRouter: () => router }));

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  router.back.mockClear();
  router.push.mockClear();
});

it("goes back to the previous page", async () => {
  vi.spyOn(window.history, "length", "get").mockReturnValue(3);
  render(<BackButton />);
  await userEvent.click(screen.getByRole("button", { name: "Back" }));
  expect(router.back).toHaveBeenCalledTimes(1);
  expect(router.push).not.toHaveBeenCalled();
});

// E.g. a profile link opened in a new tab: there is nothing to go back to, and the button must not be dead.
it("goes to the menu, or to the given page, when there is no previous page", async () => {
  vi.spyOn(window.history, "length", "get").mockReturnValue(1);
  const { rerender } = render(<BackButton />);
  await userEvent.click(screen.getByRole("button", { name: "Back" }));
  expect(router.push).toHaveBeenLastCalledWith("/dashboard");
  rerender(<BackButton fallback="/profile/messages" />);
  await userEvent.click(screen.getByRole("button", { name: "Back" }));
  expect(router.push).toHaveBeenLastCalledWith("/profile/messages");
  expect(router.back).not.toHaveBeenCalled();
});

// From /code-review: history.length also counts pages AHEAD, so after going back to a tab's first page it is
// still above 1 and the button did nothing.
it("goes to the menu on a tab's first page, even when there are pages ahead", async () => {
  vi.spyOn(window.history, "length", "get").mockReturnValue(2);
  vi.stubGlobal("navigation", { canGoBack: false });
  render(<BackButton />);
  await userEvent.click(screen.getByRole("button", { name: "Back" }));
  expect(router.push).toHaveBeenCalledWith("/dashboard");
  expect(router.back).not.toHaveBeenCalled();
});

it("goes back when the browser says there is a page behind", async () => {
  vi.stubGlobal("navigation", { canGoBack: true });
  render(<BackButton />);
  await userEvent.click(screen.getByRole("button", { name: "Back" }));
  expect(router.back).toHaveBeenCalledTimes(1);
});
