import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import MessageList from "@/components/messages/MessageList";
import MessageThread from "@/components/messages/MessageThread";

// Step 14, slice 5: comments on ratings in the Notifications list, and the page one opens: just that rating
// with its comments open. fay is looking, at ann's rating unless a test says it is her own.
vi.mock("react-toastify", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const ANN = { id: "u-ann", username: "ann" };
const message = (over = {}) => ({
  id: "m1", kind: "comment", createdAt: new Date(Date.now() - 300_000).toISOString(), read: false, body: "Worth the line?",
  from: { id: "u-gus", username: "gus" }, meal: { date: "2026-11-03", hall: "Thorne", meal: "Lunch" },
  ratingOwner: { id: "u-fay", username: "fay", isMe: true }, ...over,
});
const comment = (id: string, over = {}) => ({
  id, parentId: null as string | null, body: `body ${id}`, createdAt: new Date().toISOString(), author: ANN, isMine: false, canDelete: false, replies: [] as object[], ...over,
});
/** ann's comment "top" with the reply "r1", and another comment "other". */
const COMMENTS = [comment("top", { replies: [comment("r1", { parentId: "top" })] }), comment("other")];

/** Fake server for one opened message. Returns the requests that change something, as "METHOD path". */
function mockThread({ highlightId = "r1", isMe = false, status = 200 } = {}) {
  const writes: string[] = [];
  vi.stubGlobal("fetch", async (url: string, init: RequestInit = {}) => {
    const path = new URL(url, "http://x").pathname.replace(/^.*(?=\/api\/)/, "");
    const answer = (body: object, code = 200) => ({ ok: code < 400, status: code, json: async () => body });
    if (init.method) writes.push(`${init.method} ${path}`);
    if (init.method === "POST") return answer(comment("new", { body: JSON.parse(String(init.body)).body, isMine: true }), 201);
    if (path.endsWith("/thread")) {
      if (status !== 200) return answer({ message: "Message not found" }, status);
      return answer({
        highlightId,
        rating: {
          owner: { ...ANN, isMe },
          entry: {
            ratingId: "r-1", mealId: "m-1", serviceDate: "2026-11-03", hall: "Thorne", mealType: "Lunch",
            items: [{ category: "Main Course", items: ["Baked Ziti"] }, { category: "Desserts", items: ["Apple Crisp"] }],
            score: 4.5, ratedAt: "2026-11-03T17:00:00.000Z", isFavorite: false, commentCount: 3,
          },
        },
      });
    }
    if (path === "/api/rating-comments/r-1") return answer({ comments: COMMENTS, people: [{ ...ANN, isMe: false }] });
    return answer({});
  });
  return writes;
}
/** Renders the opened message and waits for its comments. */
async function open(onRead = () => {}) {
  render(<MessageThread messageId="m1" onRead={onRead} />);
  await screen.findByRole("textbox", { name: "Write a comment" });
}
const row = (id: string) => screen.getByText(`body ${id}`).closest("li");

beforeEach(() => localStorage.setItem("authToken", "t"));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  localStorage.clear();
});

describe("in the Notifications list", () => {
  /** Shows one message and returns its row. */
  async function shown(over: object) {
    vi.stubGlobal("fetch", async () => ({ ok: true, status: 200, json: async () => ({ messages: [message(over)] }) }));
    render(<MessageList />);
    return screen.findByRole("listitem");
  }

  it("a comment on your rating says so, with the text and the meal, and opens like the others", async () => {
    const li = await shown({});
    expect(li).toHaveTextContent("gus commented on your rating");
    expect(li).toHaveTextContent("Worth the line?");
    expect(li).toHaveTextContent("Thorne Lunch");
    expect(within(li).getByRole("link")).toHaveAttribute("href", "/profile/notifications/m1");
  });

  it.each([
    ["reply", { ...ANN, isMe: false }, "gus replied to you on ann's rating"],
    ["mention", { ...ANN, isMe: false }, "gus tagged you on ann's rating"],
    ["reply", { id: "u-fay", username: "fay", isMe: true }, "gus replied to you on your rating"],
  ])("a %s on a rating says whose rating it is", async (kind, ratingOwner, text) => {
    expect(await shown({ kind, ratingOwner })).toHaveTextContent(text);
  });

  it("campus replies and tags read as before", async () => {
    const li = await shown({ kind: "reply", ratingOwner: null });
    expect(li).toHaveTextContent("gus replied to you");
    expect(li).not.toHaveTextContent(/rating/);
  });
});

describe("opening one", () => {
  it("shows whose rating it is, the score, and the comments already open; the meal's menu is there too", async () => {
    mockThread();
    await open();
    expect(screen.getByRole("link", { name: "ann's rating" })).toHaveAttribute("href", "/people/u-ann");
    expect(screen.getByRole("heading", { name: "Thorne Lunch" })).toBeInTheDocument();
    expect(screen.getByText("Nov 3, 2026")).toBeInTheDocument();
    expect(screen.getByLabelText("Rated 4.5 out of 5")).toBeInTheDocument();
    expect(screen.getByText("Baked Ziti")).toBeInTheDocument();
    expect(screen.getByRole("button", { name: "Comments (3)" })).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("Only ann and ann's friends can see these comments")).toBeInTheDocument();
  });

  it("on your own rating it says so", async () => {
    mockThread({ isMe: true });
    await open();
    expect(screen.getByText(/your rating/i)).toBeInTheDocument();
    expect(screen.getByText("Only you and your friends can see these comments")).toBeInTheDocument();
  });

  it("points out the comment it is about; for a reply, that thread is opened", async () => {
    mockThread({ highlightId: "r1" });
    await open();
    expect(row("r1")).toHaveAttribute("aria-current", "true");
    expect(row("top")).not.toHaveAttribute("aria-current");
    expect(row("other")).not.toHaveAttribute("aria-current");
  });

  it("a top comment is pointed out without opening its replies", async () => {
    mockThread({ highlightId: "top" });
    await open();
    expect(row("top")).toHaveAttribute("aria-current", "true");
    expect(screen.queryByText("body r1")).not.toBeInTheDocument();
  });

  it("you can answer right there, whatever day the meal was", async () => {
    const writes = mockThread();
    await open();
    expect(screen.queryByText(/read-only/i)).not.toBeInTheDocument();
    await userEvent.type(screen.getByRole("textbox", { name: "Write a comment" }), "Thanks");
    await userEvent.click(screen.getByRole("button", { name: "Post" }));
    expect(await screen.findByText("Thanks", { selector: "li *" })).toBeInTheDocument();
    expect(writes).toContain("POST /api/rating-comments");
  });

  it("marks the message as read, then tells the page to refresh the number", async () => {
    const writes = mockThread();
    const onRead = vi.fn();
    await open(onRead);
    await waitFor(() => expect(onRead).toHaveBeenCalledTimes(1));
    expect(writes).toEqual(["PUT /api/messages/m1/read"]);
  });

  it("a message you can no longer open (deleted, unfriended) says so", async () => {
    const writes = mockThread({ status: 404 });
    render(<MessageThread messageId="m1" onRead={() => {}} />);
    expect(await screen.findByText(/no longer available/i)).toBeInTheDocument();
    expect(writes).toEqual([]);
  });
});
