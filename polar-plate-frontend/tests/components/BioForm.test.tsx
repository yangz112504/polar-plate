import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { toast } from "react-toastify";
import BioForm from "@/components/profile/BioForm";

// Step 11, slice 3: the bio box in Settings (optional, up to 160 characters).
vi.mock("react-toastify", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

/** Mocks PUT /api/users/me/bio. */
function mockApi(body: object, status = 200) {
  const fn = vi.fn(async (_url: string, _init?: RequestInit) => ({ ok: status < 400, status, json: async () => body }));
  vi.stubGlobal("fetch", fn);
  return fn;
}
const box = () => screen.getByRole("textbox", { name: "Bio" });
const save = () => screen.getByRole("button", { name: "Save bio" });

beforeEach(() => localStorage.setItem("authToken", "t"));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  vi.restoreAllMocks();
  localStorage.clear();
});

describe("BioForm", () => {
  it("starts with the saved bio and its length; Save stays off until something changes", async () => {
    render(<BioForm currentBio="Hello" onChanged={() => {}} />);
    expect(box()).toHaveValue("Hello");
    expect(screen.getByText("5/160")).toBeInTheDocument();
    expect(save()).toBeDisabled();
    await userEvent.type(box(), "  "); // spaces at the end are trimmed, so nothing really changed
    expect(save()).toBeDisabled();
    await userEvent.type(box(), "!");
    expect(save()).toBeEnabled();
  });

  it("saves, and takes over what the server stored", async () => {
    const fn = mockApi({ bio: "Hi there" });
    const onChanged = vi.fn();
    render(<BioForm currentBio={null} onChanged={onChanged} />);
    await userEvent.type(box(), "Hi there ");
    await userEvent.click(save());
    await waitFor(() => expect(onChanged).toHaveBeenCalledWith("Hi there"));
    const [url, init] = fn.mock.calls[0];
    expect(url).toMatch(/\/api\/users\/me\/bio$/);
    expect(init?.method).toBe("PUT");
    expect(JSON.parse(String(init?.body))).toEqual({ bio: "Hi there" });
    expect(box()).toHaveValue("Hi there");
    expect(toast.success).toHaveBeenCalledWith("Bio updated.");
  });

  it("can be cleared", async () => {
    const fn = mockApi({ bio: null });
    const onChanged = vi.fn();
    render(<BioForm currentBio="Hello" onChanged={onChanged} />);
    await userEvent.clear(box());
    await userEvent.click(save());
    await waitFor(() => expect(onChanged).toHaveBeenCalledWith(null));
    expect(JSON.parse(String(fn.mock.calls[0][1]?.body))).toEqual({ bio: "" });
  });

  it("over 160 characters: shows the count and won't save, but keeps the text so it can be shortened", async () => {
    render(<BioForm currentBio={null} onChanged={() => {}} />);
    await userEvent.click(box());
    await userEvent.paste("a".repeat(161));
    expect(screen.getByText("161/160")).toBeInTheDocument();
    expect(box()).toHaveValue("a".repeat(161));
    expect(save()).toBeDisabled();
    await userEvent.type(box(), "{Backspace}");
    expect(save()).toBeEnabled();
  });

  it("shows the server's message when it refuses, and keeps the text", async () => {
    mockApi({ message: "Bio contains an invalid character" }, 400);
    const onChanged = vi.fn();
    render(<BioForm currentBio={null} onChanged={onChanged} />);
    await userEvent.type(box(), "Hi");
    await userEvent.click(save());
    expect(await screen.findByRole("alert")).toHaveTextContent("Bio contains an invalid character");
    expect(box()).toHaveValue("Hi");
    expect(onChanged).not.toHaveBeenCalled();
  });
});
