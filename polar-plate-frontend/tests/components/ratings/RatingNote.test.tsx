import { cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import PublicProfile from "@/components/profile/PublicProfile";
import RatingHistory from "@/components/ratings/RatingHistory";

// Step 14, slice 1: the private note on the History page. It is written from the 3-dot menu, in place on
// the card, and always says who can see it (SystemDesign.md #46).
vi.mock("react-toastify", () => ({ toast: { success: vi.fn(), error: vi.fn() } }));

const ONLY_YOU = "Only you can see this";
/** One history entry. Without `note` the field is missing, as in the profile route's answer. */
const entry = (hall: string, note?: string | null) => ({
  ratingId: `r-${hall}`, commentCount: 0, mealId: `m-${hall}`, serviceDate: "2026-11-12", hall, mealType: "Lunch", items: null,
  score: 4, ratedAt: "2026-11-12T17:00:00.000Z", isFavorite: false, ...(note === undefined ? {} : { note }),
});

/** Fake server that remembers notes. `refuse` makes saving a note fail with that message. */
function fakeServer(entries: ReturnType<typeof entry>[], refuse?: string) {
  const puts: { path: string; body: unknown }[] = [];
  vi.stubGlobal("fetch", async (url: string, init: RequestInit = {}) => {
    const path = new URL(url, "http://x").pathname.replace(/^.*(?=\/api\/)/, "");
    const answer = (body: object, status = 200) => ({ ok: status < 400, status, json: async () => body });
    if (init.method === "PUT") {
      const body = JSON.parse(String(init.body));
      puts.push({ path, body });
      if (refuse) return answer({ message: refuse }, 400);
      const target = entries.find((e) => path === `/api/ratings/${e.mealId}/note`)!;
      target.note = body.note.trim() || null;
      return answer({ mealId: target.mealId, note: target.note });
    }
    if (path.endsWith("/profile")) {
      return answer({ user: { id: "u-ann", username: "ann", bio: null }, friendCount: 0, ratingCount: 1, relation: "self", streak: null });
    }
    return answer({ entries: entries.map((e) => ({ ...e })), total: entries.length });
  });
  return puts;
}

/** The card of one hall's lunch. */
const card = async (hall: string) => (await screen.findByRole("heading", { name: `${hall} Lunch` })).closest("li")!;
/** Opens a card's 3-dot menu and chooses an item. */
async function choose(hall: string, item: string) {
  const inCard = within(await card(hall));
  await userEvent.click(inCard.getByRole("button", { name: new RegExp(`^Actions for ${hall} Lunch`) }));
  await userEvent.click(inCard.getByRole("button", { name: item }));
}
const box = () => screen.getByRole("textbox", { name: "Private note" });
const save = () => screen.getByRole("button", { name: "Save note" });

beforeEach(() => localStorage.setItem("authToken", "t"));
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
  localStorage.clear();
});

describe("private note: reading it on History", () => {
  it("shows the note on its card with 'Only you can see this', and nothing on a card without one", async () => {
    fakeServer([entry("Thorne", "Get the soup."), entry("Moulton", null)]);
    render(<RatingHistory />);
    expect(await card("Thorne")).toHaveTextContent("Get the soup.");
    expect(await card("Thorne")).toHaveTextContent(ONLY_YOU);
    expect(await card("Moulton")).not.toHaveTextContent(ONLY_YOU);
  });

  it("shows markup as plain text", async () => {
    fakeServer([entry("Thorne", "<b>hi</b>")]);
    render(<RatingHistory />);
    expect(await screen.findByText("<b>hi</b>")).toBeInTheDocument();
  });
});

describe("private note: writing it", () => {
  it("'Add note' opens an empty, focused box on that card, saying who can see it; Save stays off until you type", async () => {
    fakeServer([entry("Thorne", null), entry("Moulton", null)]);
    render(<RatingHistory />);
    await choose("Thorne", "Add note");
    expect(await card("Thorne")).toContainElement(box());
    expect(box()).toHaveValue("");
    expect(box()).toHaveFocus();
    expect(box()).toHaveAccessibleDescription(expect.stringContaining(ONLY_YOU));
    expect(save()).toBeDisabled();
    await userEvent.type(box(), "   "); // only spaces: still no note
    expect(save()).toBeDisabled();
  });

  it("saves to that rating, closes the box and shows the note", async () => {
    const puts = fakeServer([entry("Thorne", null), entry("Moulton", null)]);
    render(<RatingHistory />);
    await choose("Thorne", "Add note");
    await userEvent.type(box(), "Get the soup.");
    await userEvent.click(save());
    await waitFor(() => expect(screen.queryByRole("textbox")).not.toBeInTheDocument());
    expect(puts).toEqual([{ path: "/api/ratings/m-Thorne/note", body: { note: "Get the soup." } }]);
    await waitFor(async () => expect(await card("Thorne")).toHaveTextContent("Get the soup."));
    expect(await card("Moulton")).not.toHaveTextContent("Get the soup.");
  });

  it("'Edit note' starts from the saved text; saving it empty removes the note", async () => {
    const puts = fakeServer([entry("Thorne", "Get the soup.")]);
    render(<RatingHistory />);
    await choose("Thorne", "Edit note");
    expect(box()).toHaveValue("Get the soup.");
    expect(save()).toBeDisabled(); // nothing changed yet
    await userEvent.clear(box());
    await userEvent.click(save());
    await waitFor(async () => expect(await card("Thorne")).not.toHaveTextContent(ONLY_YOU));
    expect(puts.map((p) => p.body)).toEqual([{ note: "" }]);
  });

  it("Cancel sends nothing and keeps the old note", async () => {
    const puts = fakeServer([entry("Thorne", "Get the soup.")]);
    render(<RatingHistory />);
    await choose("Thorne", "Edit note");
    await userEvent.type(box(), " Changed");
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    expect(screen.queryByRole("textbox")).not.toBeInTheDocument();
    expect(await card("Thorne")).toHaveTextContent("Get the soup.");
    expect(await card("Thorne")).not.toHaveTextContent("Changed");
    expect(puts).toEqual([]);
  });

  it("over 500 characters: shows the count and won't save, but keeps the text so it can be shortened", async () => {
    fakeServer([entry("Thorne", null)]);
    render(<RatingHistory />);
    await choose("Thorne", "Add note");
    await userEvent.click(box());
    await userEvent.paste("a".repeat(501));
    expect(screen.getByText("501/500")).toBeInTheDocument();
    expect(box()).toHaveValue("a".repeat(501));
    expect(save()).toBeDisabled();
    await userEvent.type(box(), "{Backspace}");
    expect(save()).toBeEnabled();
  });

  it("when saving fails, shows the server's message and keeps the box and its text", async () => {
    fakeServer([entry("Thorne", null)], "Note contains an invalid character");
    render(<RatingHistory />);
    await choose("Thorne", "Add note");
    await userEvent.type(box(), "Hi");
    await userEvent.click(save());
    expect(await screen.findByRole("alert")).toHaveTextContent("Note contains an invalid character");
    expect(box()).toHaveValue("Hi");
  });
});

describe("private note: deleting the rating", () => {
  it("the question says the note goes too, only when there is one", async () => {
    fakeServer([entry("Thorne", "Get the soup."), entry("Moulton", null)]);
    render(<RatingHistory />);
    await choose("Thorne", "Delete rating");
    expect(screen.getByRole("group", { name: "Confirm delete rating" })).toHaveTextContent(/your note will be deleted too/i);
    await userEvent.click(screen.getByRole("button", { name: "Cancel" }));
    await choose("Moulton", "Delete rating");
    expect(screen.getByRole("group", { name: "Confirm delete rating" })).not.toHaveTextContent(/note/i);
  });
});

describe("private note: profiles", () => {
  // The server never sends a note here. If it ever did by mistake, the page must not show it either.
  it("your own profile neither shows a note nor offers to add one", async () => {
    fakeServer([entry("Thorne", "Get the soup.")]);
    render(<PublicProfile userId="u-ann" />);
    const inCard = within(await card("Thorne"));
    await userEvent.click(inCard.getByRole("button", { name: /^Actions for Thorne Lunch/ }));
    expect(inCard.getByRole("button", { name: "View full menu" })).toBeInTheDocument();
    expect(inCard.queryByRole("button", { name: /note/i })).not.toBeInTheDocument();
    expect(await card("Thorne")).not.toHaveTextContent("Get the soup.");
  });
});
