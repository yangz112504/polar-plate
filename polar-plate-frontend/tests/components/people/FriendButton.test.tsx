import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { toast } from "react-toastify";
import FriendButton from "@/components/people/FriendButton";

// Step 11, slice 2: the button(s) for one person. What it offers depends on the relation; the parent keeps
// the relation and is told the new one after the server confirmed it.
vi.mock("react-toastify", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

type Relation = "none" | "outgoing" | "incoming" | "friends";

/** Mocks fetch with one answer for every request. */
function mockApi(body: object, status = 200) {
  const fn = vi.fn(async (_url: string, _init?: RequestInit) => ({ ok: status < 400, status, json: async () => body }));
  vi.stubGlobal("fetch", fn);
  return fn;
}
/** Renders the button for ben and returns the spy that receives the new relation. */
function show(relation: Relation) {
  const onChanged = vi.fn();
  render(<FriendButton person={{ id: "u-ben", username: "ben" }} relation={relation} onChanged={onChanged} />);
  return onChanged;
}
const button = (name: string) => screen.getByRole("button", { name });
/** "METHOD path" of the only request sent. */
const sent = (fn: ReturnType<typeof mockApi>) => {
  expect(fn).toHaveBeenCalledTimes(1);
  return `${fn.mock.calls[0][1]?.method} ${String(fn.mock.calls[0][0]).replace(/^.*(?=\/api\/)/, "")}`;
};

beforeEach(() => localStorage.setItem("authToken", "t"));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  vi.restoreAllMocks();
  localStorage.clear();
});

describe("FriendButton", () => {
  it("adds a stranger", async () => {
    const fn = mockApi({ userId: "u-ben", relation: "outgoing" });
    const onChanged = show("none");
    await userEvent.click(button("Add ben as a friend"));
    expect(sent(fn)).toBe("PUT /api/friends/u-ben");
    expect(onChanged).toHaveBeenCalledWith("outgoing");
  });

  it("reports 'friends' when the other person had already asked (the server decides)", async () => {
    mockApi({ userId: "u-ben", relation: "friends" });
    const onChanged = show("none");
    await userEvent.click(button("Add ben as a friend"));
    expect(onChanged).toHaveBeenCalledWith("friends");
  });

  it("cancels a sent request", async () => {
    const fn = mockApi({ userId: "u-ben", relation: "none" });
    const onChanged = show("outgoing");
    await userEvent.click(button("Cancel request to ben"));
    expect(sent(fn)).toBe("DELETE /api/friends/u-ben?expect=outgoing");
    expect(onChanged).toHaveBeenCalledWith("none");
  });

  it("accepts a received request", async () => {
    const fn = mockApi({ userId: "u-ben", relation: "friends" });
    const onChanged = show("incoming");
    await userEvent.click(button("Accept ben"));
    expect(sent(fn)).toBe("PUT /api/friends/u-ben/accept");
    expect(onChanged).toHaveBeenCalledWith("friends");
  });

  it("declines a received request", async () => {
    const fn = mockApi({ userId: "u-ben", relation: "none" });
    const onChanged = show("incoming");
    await userEvent.click(button("Decline ben"));
    expect(sent(fn)).toBe("DELETE /api/friends/u-ben?expect=incoming");
    expect(onChanged).toHaveBeenCalledWith("none");
  });

  it("asks before unfriending: nothing is sent until Confirm", async () => {
    const fn = mockApi({ userId: "u-ben", relation: "none" });
    const onChanged = show("friends");
    await userEvent.click(button("Unfriend ben"));
    expect(screen.getByText("Remove ben from your friends?")).toBeInTheDocument();
    expect(fn).not.toHaveBeenCalled();
    await userEvent.click(button("Confirm"));
    expect(sent(fn)).toBe("DELETE /api/friends/u-ben?expect=friends");
    expect(onChanged).toHaveBeenCalledWith("none");
  });

  it("Cancel keeps the friend", async () => {
    const fn = mockApi({});
    show("friends");
    await userEvent.click(button("Unfriend ben"));
    await userEvent.click(button("Cancel"));
    expect(fn).not.toHaveBeenCalled();
    expect(button("Unfriend ben")).toBeInTheDocument();
  });

  it("can't be sent twice while the first request is still running", async () => {
    const fn = vi.fn(() => new Promise(() => {})); // never answers
    vi.stubGlobal("fetch", fn);
    show("none");
    await userEvent.click(button("Add ben as a friend"));
    expect(button("Add ben as a friend")).toBeDisabled();
    await userEvent.click(button("Add ben as a friend"));
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it("shows the server's message when it refuses, keeps the relation, and can be tried again", async () => {
    mockApi({ message: "Too many friend requests. Try again later." }, 429);
    const onChanged = show("none");
    await userEvent.click(button("Add ben as a friend"));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Too many friend requests. Try again later.", { autoClose: 4000 }));
    expect(onChanged).not.toHaveBeenCalled();
    expect(button("Add ben as a friend")).toBeEnabled();
  });

  // From /code-review: ben accepted after this page was loaded.
  it("a refused cancel (409) shows the message and reports how things really stand", async () => {
    mockApi({ relation: "friends", message: "You are friends now, so nothing was removed." }, 409);
    const onChanged = show("outgoing");
    await userEvent.click(button("Cancel request to ben"));
    await waitFor(() => expect(onChanged).toHaveBeenCalledWith("friends"));
    expect(toast.error).toHaveBeenCalledWith("You are friends now, so nothing was removed.", { autoClose: 4000 });
  });

  it("says so when the server can't be reached", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubGlobal("fetch", async () => { throw new Error("offline"); });
    show("none");
    await userEvent.click(button("Add ben as a friend"));
    await waitFor(() => expect(toast.error).toHaveBeenCalledWith("Couldn't reach the server. Please try again.", { autoClose: 4000 }));
  });
});
