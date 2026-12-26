import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import PublicProfile from "@/components/profile/PublicProfile";

// Step 15, slice 3: "Share profile" on your own profile opens a pop-up with a QR code and the link.
vi.mock("react-toastify", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));
// The real one draws squares nobody can read in a test. This one shows which text it was asked to draw.
vi.mock("qrcode.react", () => ({ QRCodeSVG: ({ value }: { value: string }) => <svg data-testid="qr" data-value={value} /> }));

/** The link is built from the address the site is open on, so it needs no change when the app is deployed. */
const LINK = `${window.location.origin}/people/u-ann`;

/** Fake server for the profile of "ann". Returns the requests made, e.g. "GET /api/users/u-ann/profile". */
function mockApi(relation: "self" | "friends" | "none") {
  const calls: string[] = [];
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    calls.push(`${init?.method ?? "GET"} ${url}`);
    const body = url.endsWith("/profile")
      ? { user: { id: "u-ann", username: "ann", bio: null }, friendCount: 0, ratingCount: 0, relation, streak: null }
      : { entries: [], total: 0 };
    return { ok: true, status: 200, json: async () => body };
  });
  return calls;
}

/** Gives the browser a feature, or takes it away with `undefined`. */
const setFeature = (name: "clipboard" | "share", value: unknown) =>
  Object.defineProperty(navigator, name, { value, configurable: true, writable: true });

/** Opens the pop-up on your own profile. */
async function openShare() {
  render(<PublicProfile userId="u-ann" />);
  await userEvent.click(await screen.findByRole("button", { name: "Share profile" }));
  return screen.getByRole("dialog", { name: "Share profile" });
}

// The fake browser may lack the modal methods of <dialog>; see CommentsSheet.test.tsx.
beforeAll(() => {
  const proto = HTMLDialogElement.prototype;
  proto.showModal ??= function (this: HTMLDialogElement) {
    this.open = true;
  };
});
beforeEach(() => {
  localStorage.setItem("authToken", "t");
  setFeature("clipboard", { writeText: vi.fn(async () => {}) });
  setFeature("share", undefined);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe("the Share profile button", () => {
  it.each(["friends", "none"] as const)("is missing on someone else's profile (%s)", async (relation) => {
    mockApi(relation);
    render(<PublicProfile userId="u-ann" />);
    await screen.findByRole("heading", { level: 1, name: "ann" });
    expect(screen.queryByRole("button", { name: "Share profile" })).not.toBeInTheDocument();
  });

  it("opens a pop-up with your name, the QR code and the same link as text, without asking the server", async () => {
    const calls = mockApi("self");
    render(<PublicProfile userId="u-ann" />);
    const button = await screen.findByRole("button", { name: "Share profile" });
    await screen.findByText("No ratings yet."); // everything has loaded
    const before = calls.length;
    await userEvent.click(button);
    const dialog = within(screen.getByRole("dialog", { name: "Share profile" }));
    expect(dialog.getByText("ann")).toBeInTheDocument();
    expect(dialog.getByTestId("qr")).toHaveAttribute("data-value", LINK);
    expect(dialog.getByText(LINK)).toBeInTheDocument();
    expect(calls).toHaveLength(before);
  });

  it("closes with the X", async () => {
    mockApi("self");
    await openShare();
    await userEvent.click(screen.getByRole("button", { name: "Close share profile" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
});

describe("Copy link", () => {
  it("copies the link and says so", async () => {
    mockApi("self");
    const dialog = within(await openShare());
    await userEvent.click(dialog.getByRole("button", { name: "Copy link" }));
    expect(navigator.clipboard.writeText).toHaveBeenCalledWith(LINK);
    await waitFor(() => expect(dialog.getByRole("status")).toHaveTextContent("Link copied"));
  });

  it.each([
    ["the browser refuses", { writeText: vi.fn(async () => { throw new Error("denied"); }) }],
    ["the browser can't copy (a page without HTTPS)", undefined],
  ])("says what to do instead when %s", async (_what, clipboard) => {
    setFeature("clipboard", clipboard);
    mockApi("self");
    const dialog = within(await openShare());
    await userEvent.click(dialog.getByRole("button", { name: "Copy link" }));
    await waitFor(() => expect(dialog.getByRole("status")).toHaveTextContent("Couldn't copy. Select the link above instead."));
    expect(dialog.getByText(LINK)).toBeInTheDocument();
  });
});

describe("the phone's share sheet", () => {
  it("has no button where the browser doesn't support it", async () => {
    mockApi("self");
    const dialog = within(await openShare());
    expect(dialog.queryByRole("button", { name: "Share" })).not.toBeInTheDocument();
  });

  // Two separate fields, and a line break after the message for apps that glue the two together.
  it("gets an invitation and the link, clearly apart", async () => {
    const share = vi.fn(async (_data: ShareData) => {});
    setFeature("share", share);
    mockApi("self");
    const dialog = within(await openShare());
    await userEvent.click(dialog.getByRole("button", { name: "Share" }));
    expect(share).toHaveBeenCalledWith(
      expect.objectContaining({
        text: "I'm rating Bowdoin dining hall meals on Polar Plate. Add me and see what's worth eating!\n",
        url: LINK,
      }),
    );
    expect(dialog.getByRole("status")).toBeEmptyDOMElement();
  });

  it.each([
    ["stays quiet when you close it without sharing", "AbortError", ""],
    ["says so when it fails", "NotAllowedError", "Couldn't open sharing. Copy the link instead."],
  ])("%s", async (_what, errorName, message) => {
    const share = vi.fn(async () => { throw new DOMException("x", errorName); });
    setFeature("share", share);
    mockApi("self");
    const dialog = within(await openShare());
    await userEvent.click(dialog.getByRole("button", { name: "Share" }));
    await waitFor(() => expect(dialog.getByRole("status").textContent).toBe(message));
    expect(share).toHaveBeenCalledTimes(1);
  });
});
