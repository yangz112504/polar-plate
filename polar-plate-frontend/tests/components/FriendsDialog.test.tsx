import { cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { toast } from "react-toastify";
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from "vitest";
import PublicProfile from "@/components/profile/PublicProfile";

// Step 12, slice 3: "2 friends" in the profile header opens a pop-up with that person's friends. Tested through
// the whole profile, because the count in the header and the list in the pop-up must stay in step.
vi.mock("react-toastify", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

type Person = { id: string; username: string };
const FAY = { id: "u-fay", username: "fay" };
const SAM = { id: "u-sam", username: "Sam_B" };

/**
 * Fake server for the profile of "ann", which is your own with relation "self". It remembers unfriending, so a
 * reloaded profile or list is right too.
 * @param opts.listFails The friends list answers 500.
 * @param opts.unfriendFails Unfriending answers 500.
 * @returns The requests made, e.g. "GET /api/users/u-ann/friends".
 */
function mockApi(opts: { relation: "self" | "friends" | "none"; friends?: Person[]; listFails?: boolean; unfriendFails?: boolean }) {
  let friends = opts.friends ?? [FAY, SAM];
  const calls: string[] = [];
  vi.stubGlobal("fetch", async (url: string, init?: RequestInit) => {
    const path = new URL(url, "http://x").pathname.replace(/^.*(?=\/api\/)/, "");
    const method = init?.method ?? "GET";
    calls.push(`${method} ${path}`);
    const answer = (body: object, status = 200) => ({ ok: status < 400, status, json: async () => body });
    if (method === "DELETE") {
      if (opts.unfriendFails) return answer({ message: "boom" }, 500);
      const userId = path.split("/").pop();
      friends = friends.filter((f) => f.id !== userId);
      return answer({ userId, relation: "none" });
    }
    if (path.endsWith("/profile")) {
      return answer({
        user: { id: "u-ann", username: "ann", bio: null },
        friendCount: friends.length,
        ratingCount: 0,
        relation: opts.relation,
        streak: opts.relation === "none" ? null : { current: 0, longest: 0, ratedToday: false },
      });
    }
    if (path.endsWith("/history")) return answer({ entries: [], total: 0 });
    return opts.listFails ? answer({ message: "boom" }, 500) : answer({ friends });
  });
  return calls;
}

const LIST_REQUEST = "GET /api/users/u-ann/friends";
/** Renders the profile and presses the friends count. Returns the open pop-up. */
async function openDialog(count = "2 friends") {
  render(<PublicProfile userId="u-ann" />);
  await userEvent.click(await screen.findByRole("button", { name: count }));
  return screen.getByRole("dialog", { name: "Friends" });
}
/** The names listed in the pop-up, in order. */
const names = (dialog: HTMLElement) => within(dialog).queryAllByRole("link").map((a) => a.textContent);

// jsdom may lack the modal methods of <dialog>; see CommentsSheet.test.tsx.
beforeAll(() => {
  const proto = HTMLDialogElement.prototype;
  proto.showModal ??= function (this: HTMLDialogElement) {
    this.open = true;
  };
  proto.close ??= function (this: HTMLDialogElement) {
    this.open = false;
    this.dispatchEvent(new Event("close"));
  };
});
beforeEach(() => localStorage.setItem("authToken", "t"));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  vi.clearAllMocks();
  localStorage.clear();
});

describe("Friends pop-up: opening and closing", () => {
  it("opens from the count for yourself and for friends, and loads the list only then", async () => {
    for (const relation of ["self", "friends"] as const) {
      const calls = mockApi({ relation });
      render(<PublicProfile userId="u-ann" />);
      const count = await screen.findByRole("button", { name: "2 friends" });
      expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
      expect(calls).not.toContain(LIST_REQUEST);
      await userEvent.click(count);
      const dialog = screen.getByRole("dialog", { name: "Friends" });
      await within(dialog).findByRole("link", { name: "fay" });
      expect(calls.filter((c) => c === LIST_REQUEST)).toHaveLength(1);
      cleanup();
    }
  });

  it("is plain text for a stranger: nothing to press", async () => {
    mockApi({ relation: "none" });
    render(<PublicProfile userId="u-ann" />);
    const numbers = await screen.findByRole("list", { name: "Profile numbers" });
    expect(numbers).toHaveTextContent(/2\s*friends/);
    expect(within(numbers).queryByRole("button")).not.toBeInTheDocument();
  });

  it("closes with ✕, and can be opened again", async () => {
    mockApi({ relation: "friends" });
    const dialog = await openDialog();
    await userEvent.click(within(dialog).getByRole("button", { name: "Close friends" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    await userEvent.click(screen.getByRole("button", { name: "2 friends" }));
    expect(screen.getByRole("dialog", { name: "Friends" })).toBeInTheDocument();
  });

  it("closes with Escape (the browser closes the dialog and fires 'close')", async () => {
    mockApi({ relation: "friends" });
    const dialog = (await openDialog()) as HTMLDialogElement;
    dialog.open = false; // what Escape does natively
    fireEvent(dialog, new Event("close"));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("closes on a press on the backdrop, but not when the press started inside", async () => {
    mockApi({ relation: "friends" });
    const dialog = await openDialog();
    fireEvent.pointerDown(await within(dialog).findByRole("searchbox"));
    fireEvent.click(dialog); // selecting text that ends outside the pop-up reports its click here
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    fireEvent.pointerDown(dialog); // the <dialog> itself is the backdrop
    fireEvent.click(dialog);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });
});

describe("Friends pop-up: the list and its search", () => {
  it("lists the friends, each linking to their profile", async () => {
    mockApi({ relation: "friends" });
    const dialog = await openDialog();
    expect(await within(dialog).findByRole("link", { name: "fay" })).toHaveAttribute("href", "/people/u-fay");
    expect(within(dialog).getByRole("link", { name: "Sam_B" })).toHaveAttribute("href", "/people/u-sam");
  });

  it("'Search username' filters the loaded list without a request, ignoring case and spaces around it", async () => {
    const calls = mockApi({ relation: "friends" });
    const dialog = await openDialog();
    const box = await within(dialog).findByRole("searchbox", { name: "Search username" });
    await within(dialog).findByRole("link", { name: "fay" });
    const before = calls.length;
    await userEvent.type(box, " sAM ");
    expect(names(dialog)).toEqual(["Sam_B"]);
    await userEvent.clear(box);
    await userEvent.type(box, "_b"); // any part of the name, not only its start
    expect(names(dialog)).toEqual(["Sam_B"]);
    await userEvent.clear(box);
    expect(names(dialog)).toEqual(["fay", "Sam_B"]);
    // Longer than the 200 ms pause of the people search, so a request sent after a pause would be seen.
    await new Promise((resolve) => setTimeout(resolve, 300));
    expect(calls).toHaveLength(before);
  });

  it("says so when nobody matches, which is not the same as having no friends", async () => {
    mockApi({ relation: "friends" });
    const dialog = await openDialog();
    await within(dialog).findByRole("link", { name: "fay" });
    await userEvent.type(within(dialog).getByRole("searchbox"), "zzz");
    expect(names(dialog)).toEqual([]);
    expect(within(dialog).getByRole("status")).toHaveTextContent("No one found.");
    expect(within(dialog).queryByText("No friends yet")).not.toBeInTheDocument();
  });

  it("says 'No friends yet' when there are none", async () => {
    for (const relation of ["self", "friends"] as const) {
      mockApi({ relation, friends: [] });
      const dialog = await openDialog("0 friends");
      expect(await within(dialog).findByText("No friends yet")).toBeInTheDocument();
      // Slice 4: your own empty list shows where to find people. Someone else's list can't use that.
      const findPeople = within(dialog).queryByRole("link", { name: "Find people" });
      if (relation === "self") expect(findPeople).toHaveAttribute("href", "/dashboard?tab=people");
      else expect(findPeople).not.toBeInTheDocument();
      cleanup();
    }
  });

  it("says so when the list can't be loaded, instead of 'No friends yet'", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    mockApi({ relation: "friends", listFails: true });
    const dialog = await openDialog();
    expect(await within(dialog).findByText("Couldn't load the friends list.")).toBeInTheDocument();
    expect(within(dialog).queryByText("No friends yet")).not.toBeInTheDocument();
  });
});

describe("Friends pop-up: unfriending", () => {
  it("a friend's list has no friend buttons: ✕ is the only button", async () => {
    mockApi({ relation: "friends" });
    const dialog = await openDialog();
    await within(dialog).findByRole("link", { name: "fay" });
    expect(within(dialog).getAllByRole("button").map((b) => b.getAttribute("aria-label"))).toEqual(["Close friends"]);
  });

  it("your own list asks first; Cancel changes nothing", async () => {
    const calls = mockApi({ relation: "self" });
    const dialog = await openDialog();
    await userEvent.click(await within(dialog).findByRole("button", { name: "Unfriend fay" }));
    expect(within(dialog).getByText("Remove fay from your friends?")).toBeInTheDocument();
    await userEvent.click(within(dialog).getByRole("button", { name: "Cancel" }));
    expect(names(dialog)).toEqual(["fay", "Sam_B"]);
    expect(calls.some((c) => c.startsWith("DELETE"))).toBe(false);
  });

  it("after confirming, the person leaves the list, the pop-up stays open and the header's count goes down", async () => {
    const calls = mockApi({ relation: "self" });
    const dialog = await openDialog();
    await userEvent.click(await within(dialog).findByRole("button", { name: "Unfriend fay" }));
    await userEvent.click(within(dialog).getByRole("button", { name: "Confirm" }));
    await waitFor(() => expect(names(dialog)).toEqual(["Sam_B"]));
    expect(calls).toContain("DELETE /api/friends/u-fay");
    expect(screen.getByRole("dialog", { name: "Friends" })).toBe(dialog); // the same one, not closed and reopened
    // `hidden`: a real browser makes the page behind a modal dialog inert.
    expect(await screen.findByRole("button", { name: "1 friend", hidden: true })).toBeInTheDocument();
  });

  // From /code-review: the count was lowered by hand from the number loaded with the page, so it could reach -1.
  it("shows the right count when someone became a friend after the page had loaded", async () => {
    const friends: Person[] = [];
    mockApi({ relation: "self", friends });
    render(<PublicProfile userId="u-ann" />);
    const count = await screen.findByRole("button", { name: "0 friends" });
    friends.push(FAY, SAM); // both accept your request now
    await userEvent.click(count);
    const dialog = screen.getByRole("dialog", { name: "Friends" });
    await userEvent.click(await within(dialog).findByRole("button", { name: "Unfriend fay" }));
    await userEvent.click(within(dialog).getByRole("button", { name: "Confirm" }));
    expect(await screen.findByRole("button", { name: "1 friend", hidden: true })).toBeInTheDocument();
    expect(names(dialog)).toEqual(["Sam_B"]);
  });

  it("keeps the person and the count when unfriending fails, and shows an error", async () => {
    mockApi({ relation: "self", unfriendFails: true });
    const dialog = await openDialog();
    await userEvent.click(await within(dialog).findByRole("button", { name: "Unfriend fay" }));
    await userEvent.click(within(dialog).getByRole("button", { name: "Confirm" }));
    // Inside the pop-up: a toast would be drawn behind it (from /code-review).
    expect(await within(dialog).findByRole("alert")).toHaveTextContent("boom");
    expect(toast.error).not.toHaveBeenCalled();
    expect(names(dialog)).toEqual(["fay", "Sam_B"]);
    expect(screen.getByRole("button", { name: "2 friends", hidden: true })).toBeInTheDocument();
  });
});

// The empty area below a short list belongs to the <dialog> itself, just like the backdrop, so only the position of
// the click tells them apart. The fake browser has no layout, so the pop-up gets a box by hand: 100-300 both ways.
describe("a click that lands on the <dialog> itself", () => {
  it.each([
    ["stays open inside its box (the empty area below the list)", 200, 250, true],
    ["closes beside its box (the backdrop)", 50, 250, false],
    ["closes below its box (the backdrop)", 200, 350, false],
  ])("%s", async (_what, clientX, clientY, staysOpen) => {
    mockApi({ relation: "self" });
    const dialog = await openDialog();
    dialog.getBoundingClientRect = () => new DOMRect(100, 100, 200, 200);
    fireEvent.pointerDown(dialog, { clientX, clientY });
    fireEvent.click(dialog, { clientX, clientY });
    expect(screen.queryAllByRole("dialog")).toHaveLength(staysOpen ? 1 : 0);
  });
});
