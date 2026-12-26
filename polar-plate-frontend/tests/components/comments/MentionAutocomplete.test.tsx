import { cleanup, createEvent, fireEvent, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import Comments from "@/components/comments/Comments";
import { useComments } from "@/lib/useComments";

// Step 10, slice 3: typing @ plus 2 letters in the comment box suggests usernames.

const USERS = [{ id: "u1", username: "bob" }, { id: "u2", username: "bobby" }];
const COMMENT = {
  id: "c1", parentId: null, body: "hey @bob try it", mentions: [{ id: "u-bob", username: "bob" }], createdAt: new Date().toISOString(), author: { id: "u9", username: "ann" },
  upvotes: 0, downvotes: 0, myVote: 0, isMine: false, replies: [],
};

type Answer = { status?: number; users?: typeof USERS; wait?: Promise<void> };
/** Mocks fetch: the comment list is `COMMENT`; a username search answers with `onSearch(q)` (default: bob, bobby). */
function mockApi(onSearch: (q: string) => Answer = () => ({ users: USERS })) {
  const searches: string[] = [];
  vi.stubGlobal("fetch", async (url: string) => {
    if (!url.includes("/api/users/search")) return { ok: true, status: 200, json: async () => ({ comments: [COMMENT] }) };
    const q = new URL(url, "http://x").searchParams.get("q") ?? "";
    searches.push(q);
    const { status = 200, users = [], wait } = onSearch(q);
    await wait;
    return { ok: status < 400, status, json: async () => (status < 400 ? { users } : { message: "no" }) };
  });
  return searches;
}

function Harness() {
  return <Comments thread={useComments("Thorne", "Lunch", "2026-11-12")} />;
}
const box = () => screen.getByLabelText("Write a comment") as HTMLTextAreaElement;
const options = () => screen.queryAllByRole("option").map((o) => o.textContent);
const selected = () => screen.getByRole("option", { selected: true });
/** Renders the comments, types `text` and waits for the suggestions. */
async function openList(text = "hi @bo") {
  render(<Harness />);
  await userEvent.type(box(), text);
  await screen.findByRole("listbox", { name: /people/i });
}
/** Long enough for the 200 ms pause plus an answer; used to show that something did NOT happen. */
const settle = () => new Promise((r) => setTimeout(r, 350));

beforeEach(() => localStorage.setItem("authToken", "t"));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  localStorage.clear();
});

describe("suggesting", () => {
  it("shows matching usernames, the first one selected and announced through the box", async () => {
    mockApi();
    await openList();
    expect(options()).toEqual([expect.stringContaining("bob"), expect.stringContaining("bobby")]);
    expect(selected()).toHaveTextContent("bob");
    expect(box()).toHaveAttribute("aria-activedescendant", selected().id);
    expect(box()).toHaveAttribute("aria-controls", screen.getByRole("listbox").id);
  });

  it("waits for a pause in typing: one search for the whole word, not one per letter", async () => {
    const searches = mockApi();
    await openList("@bobb");
    expect(searches).toEqual(["bobb"]);
  });

  it("does not search for one letter, an email, or plain text", async () => {
    const searches = mockApi();
    render(<Harness />);
    await userEvent.type(box(), "soup @b me@bowdoin.edu bob");
    await settle();
    expect(searches).toEqual([]);
  });

  it.each([
    ["nobody matches", { users: [] }],
    ["the search fails (e.g. rate limited)", { status: 429 }],
  ])("shows no list and no error when %s", async (_label, answer) => {
    vi.spyOn(console, "error").mockImplementation(() => {});
    const searches = mockApi(() => answer);
    render(<Harness />);
    await userEvent.type(box(), "@zed");
    await waitFor(() => expect(searches).toEqual(["zed"]));
    await settle();
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
    expect(screen.queryByRole("alert")).not.toBeInTheDocument();
  });

  it("ignores a slow answer for text that has changed since", async () => {
    let release = () => {};
    const wait = new Promise<void>((r) => (release = r));
    const searches = mockApi((q) => (q === "bo" ? { users: USERS, wait } : { users: [{ id: "u3", username: "bozo" }] }));
    render(<Harness />);
    await userEvent.type(box(), "@bo");
    await waitFor(() => expect(searches).toEqual(["bo"]));
    await userEvent.type(box(), "z");
    await screen.findByText(/bozo/);
    release();
    await settle();
    expect(options()).toEqual([expect.stringContaining("bozo")]);
  });

  it("closes when the tag is finished with a space, and when the box loses focus", async () => {
    mockApi();
    await openList("@bo");
    await userEvent.type(box(), " ");
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
    await userEvent.type(box(), "@bo");
    await screen.findByRole("listbox");
    fireEvent.blur(box());
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
  });
});

describe("picking", () => {
  it.each([["Enter", "{Enter}"], ["Tab", "{Tab}"]])("%s inserts the selected name, keeps focus and closes the list", async (_label, key) => {
    mockApi();
    await openList();
    await userEvent.keyboard(key);
    expect(box()).toHaveValue("hi @bob ");
    expect(box()).toHaveFocus();
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
  });

  it("arrow keys move the selection and wrap around", async () => {
    mockApi();
    await openList();
    await userEvent.keyboard("{ArrowDown}");
    expect(selected()).toHaveTextContent("bobby");
    await userEvent.keyboard("{ArrowDown}");
    expect(selected()).not.toHaveTextContent("bobby");
    await userEvent.keyboard("{ArrowUp}{Enter}");
    expect(box()).toHaveValue("hi @bobby ");
  });

  it("a click or tap picks too, and typing continues after the name", async () => {
    mockApi();
    await openList();
    await userEvent.click(screen.getByText(/bobby/));
    expect(box()).toHaveFocus();
    await userEvent.keyboard("ok");
    expect(box()).toHaveValue("hi @bobby ok");
  });

  // From /code-review: picking a name that is already fully typed left an old caret position behind.
  it("picking a fully typed name moves the caret past the space, and later typing stays where the user is", async () => {
    mockApi();
    render(<Harness />);
    fireEvent.change(box(), { target: { value: " there" } });
    box().setSelectionRange(0, 0);
    await userEvent.type(box(), "@bob", { initialSelectionStart: 0, initialSelectionEnd: 0 });
    await screen.findByRole("listbox");
    await userEvent.keyboard("{Enter}");
    expect(box()).toHaveValue("@bob there");
    expect(box().selectionStart).toBe(5);
    await userEvent.type(box(), "!?"); // clicks first, which puts the caret at the end
    expect(box()).toHaveValue("@bob there!?");
  });

  it("with no list open, Enter still makes a new line", async () => {
    mockApi();
    render(<Harness />);
    await userEvent.type(box(), "one{Enter}two");
    expect(box()).toHaveValue("one\ntwo");
  });
});

describe("Escape", () => {
  /** Presses Escape in the box; returns true if the key was handled there, so the browser won't also close the sheet. */
  function escape(): boolean {
    const event = createEvent.keyDown(box(), { key: "Escape" });
    fireEvent(box(), event);
    return event.defaultPrevented;
  }

  it("closes only the suggestions the first time; the next Escape is left for the sheet", async () => {
    mockApi();
    await openList();
    expect(escape()).toBe(true);
    expect(screen.queryByRole("listbox")).not.toBeInTheDocument();
    expect(box()).toHaveValue("hi @bo");
    expect(escape()).toBe(false);
  });
});

describe("tags in posted comments", () => {
  it("are bold, and the text around them is not", async () => {
    mockApi();
    render(<Harness />);
    expect(await screen.findByText("@bob")).toHaveClass("font-semibold");
    expect(screen.getByText(/try it/)).toHaveTextContent("hey @bob try it");
    expect(screen.getByText(/try it/)).not.toHaveClass("font-semibold");
  });
});
