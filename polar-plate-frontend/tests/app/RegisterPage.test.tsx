import { cleanup, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, expect, it, vi } from "vitest";
import RegisterPage from "@/app/register/page";

// From /code-review: the hints in the boxes still named the old rules (6+ and 3-30 characters).
vi.mock("next/navigation", () => ({ useRouter: () => ({ push: vi.fn() }) }));
afterEach(cleanup);

it("the hints name the same limits as the error messages", async () => {
  render(<RegisterPage />);
  const username = screen.getByLabelText("Username:");
  const password = screen.getByLabelText("Password:");
  expect(username).toHaveAttribute("placeholder", expect.stringContaining("3-20 char"));
  expect(password).toHaveAttribute("placeholder", "Minimum 8 characters");

  // One over and one under those limits, so the hints can't drift from the real rules again.
  await userEvent.type(username, "a".repeat(21));
  await userEvent.type(password, "a".repeat(7));
  await userEvent.click(screen.getByRole("button", { name: /register|sign up|create/i }));
  expect(await screen.findByText("Username must be at most 20 characters.")).toBeInTheDocument();
  expect(screen.getByText("Password must be at least 8 characters.")).toBeInTheDocument();
});
