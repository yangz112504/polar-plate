import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import FriendList from "@/components/profile/FriendList";

// Step 11, slice 2: the Friends page. Requests waiting for you, your friends, requests you sent, and a search.
vi.mock("react-toastify", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

type P = { id: string; username: string };
const person = (username: string): P => ({ id: `u-${username}`, username });
type Lists = { friends: P[]; incoming: P[]; outgoing: P[] };
const EMPTY: Lists = { friends: [], incoming: [], outgoing: [] };

/**
 * A tiny fake server: answers the list, the search, and changes to `lists`.
 * @param lists What GET /api/friends returns; a change request may replace it through `onChange`.
 */
function mockApi(lists: Lists, opts: { found?: P[]; onChange?: (method: string, url: string) => Lists; listStatus?: number } = {}) {
  let current = lists;
  const fn = vi.fn(async (url: string, init?: RequestInit) => {
    const method = init?.method ?? "GET";
    const answer = (body: object, status = 200) => ({ ok: status < 400, status, json: async () => body });
    if (url.includes("/api/users/search")) return answer({ users: opts.found ?? [] });
    if (method === "GET") return answer(current, opts.listStatus ?? 200);
    current = opts.onChange?.(method, url) ?? current;
    return answer({ relation: method === "DELETE" ? "none" : url.endsWith("/accept") ? "friends" : "outgoing" });
  });
  vi.stubGlobal("fetch", fn);
  return fn;
}
const section = (name: string | RegExp) => screen.findByRole("region", { name });
const searches = (fn: ReturnType<typeof mockApi>) => fn.mock.calls.map((c) => c[0]).filter((u) => u.includes("/search"));

beforeEach(() => localStorage.setItem("authToken", "t"));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  localStorage.clear();
});

describe("FriendList: the three lists", () => {
  it("shows requests, friends and sent requests, each with its own action", async () => {
    mockApi({ friends: [person("cat"), person("dan")], incoming: [person("ben")], outgoing: [person("eve")] });
    render(<FriendList />);
    const requests = await section("Requests (1)");
    expect(within(requests).getByText("ben")).toBeInTheDocument();
    expect(within(requests).getByRole("button", { name: "Accept ben" })).toBeInTheDocument();
    expect(within(requests).getByRole("button", { name: "Decline ben" })).toBeInTheDocument();
    const friends = await section("Your friends (2)");
    expect(within(friends).getAllByRole("listitem").map((li) => li.textContent)).toEqual([
      expect.stringContaining("cat"), expect.stringContaining("dan"),
    ]);
    expect(within(await section("Sent (1)")).getByRole("button", { name: "Cancel request to eve" })).toBeInTheDocument();
  });

  it("hides empty request lists, and explains an empty friends list", async () => {
    mockApi(EMPTY);
    render(<FriendList />);
    expect(await screen.findByText(/no friends yet/i)).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: /^Requests/ })).not.toBeInTheDocument();
    expect(screen.queryByRole("region", { name: /^Sent/ })).not.toBeInTheDocument();
  });

  it("accepting moves the person to friends and tells the page, so the badge can update", async () => {
    mockApi({ ...EMPTY, incoming: [person("ben")] }, { onChange: () => ({ ...EMPTY, friends: [person("ben")] }) });
    const onChanged = vi.fn();
    render(<FriendList onChanged={onChanged} />);
    await userEvent.click(await screen.findByRole("button", { name: "Accept ben" }));
    expect(within(await section("Your friends (1)")).getByText("ben")).toBeInTheDocument();
    expect(screen.queryByRole("region", { name: /^Requests/ })).not.toBeInTheDocument();
    expect(onChanged).toHaveBeenCalledTimes(1);
  });

  it("says so when loading fails, instead of claiming there are no friends", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    mockApi(EMPTY, { listStatus: 500 });
    render(<FriendList />);
    expect(await screen.findByText(/couldn't load your friends/i)).toBeInTheDocument();
    expect(screen.queryByText(/no friends yet/i)).not.toBeInTheDocument();
  });
});

describe("FriendList: finding people", () => {
  const box = () => screen.findByRole("searchbox", { name: "Find people by username" });

  it("searches once after typing pauses, and offers the action that fits each person", async () => {
    const fn = mockApi(
      { friends: [person("benny")], incoming: [person("benji")], outgoing: [person("beno")] },
      { found: [person("ben"), person("benji"), person("benny"), person("beno")] },
    );
    render(<FriendList />);
    await userEvent.type(await box(), "ben");
    const results = await section("Search results");
    expect(within(results).getByRole("button", { name: "Add ben as a friend" })).toBeInTheDocument();
    expect(within(results).getByRole("button", { name: "Accept benji" })).toBeInTheDocument();
    expect(within(results).getByRole("button", { name: "Unfriend benny" })).toBeInTheDocument();
    expect(within(results).getByRole("button", { name: "Cancel request to beno" })).toBeInTheDocument();
    expect(searches(fn)).toHaveLength(1);
    expect(searches(fn)[0]).toMatch(/q=ben$/);
  });

  it("after adding someone, the result and the Sent list both show it", async () => {
    mockApi(EMPTY, { found: [person("ben")], onChange: () => ({ ...EMPTY, outgoing: [person("ben")] }) });
    render(<FriendList />);
    await userEvent.type(await box(), "ben");
    await userEvent.click(await screen.findByRole("button", { name: "Add ben as a friend" }));
    expect(within(await section("Sent (1)")).getByText("ben")).toBeInTheDocument();
    expect(within(await section("Search results")).getByRole("button", { name: "Cancel request to ben" })).toBeInTheDocument();
  });

  it("does not search for one letter or for characters a username can't have", async () => {
    const fn = mockApi(EMPTY);
    render(<FriendList />);
    await userEvent.type(await box(), "b");
    await act(() => new Promise((r) => setTimeout(r, 300)));
    await userEvent.type(await box(), "e!");
    await act(() => new Promise((r) => setTimeout(r, 300)));
    expect(searches(fn)).toEqual([]);
  });

  it("says when nobody matches, and clears the results with the box", async () => {
    mockApi(EMPTY, { found: [] });
    render(<FriendList />);
    await userEvent.type(await box(), "zzz");
    expect(await screen.findByText("No one found.")).toBeInTheDocument();
    await userEvent.clear(await box());
    await waitFor(() => expect(screen.queryByText("No one found.")).not.toBeInTheDocument());
  });

  it("ignores a slow answer for text that has changed since", async () => {
    let answerFirst: () => void = () => {};
    vi.stubGlobal("fetch", async (url: string) => {
      const answer = (body: object) => ({ ok: true, status: 200, json: async () => body });
      if (url.endsWith("/api/friends")) return answer(EMPTY);
      if (url.endsWith("q=ben")) return new Promise((r) => { answerFirst = () => r(answer({ users: [person("ben")] })); });
      return answer({ users: [person("cat")] });
    });
    render(<FriendList />);
    await userEvent.type(await box(), "ben");
    await act(() => new Promise((r) => setTimeout(r, 300)));
    await userEvent.clear(await box());
    await userEvent.type(await box(), "cat");
    expect(await screen.findByText("cat")).toBeInTheDocument();
    await act(async () => answerFirst());
    expect(screen.queryByText("ben")).not.toBeInTheDocument();
  });

  it("says so when the search fails", async () => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    vi.stubGlobal("fetch", async (url: string) =>
      url.endsWith("/api/friends")
        ? { ok: true, status: 200, json: async () => EMPTY }
        : { ok: false, status: 429, json: async () => ({ message: "Too many searches. Try again in a minute." }) });
    render(<FriendList />);
    await userEvent.type(await box(), "ben");
    expect(await screen.findByText("Too many searches. Try again in a minute.")).toBeInTheDocument();
  });
});
