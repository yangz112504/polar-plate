import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeAll, describe, expect, it } from "vitest";
import CommentsSheet from "@/components/comments/CommentsSheet";

// jsdom may not implement the modal methods of <dialog>; real browsers do. Stub only what is missing,
// mimicking the browser: showModal opens it, close closes it and fires "close".
beforeAll(() => {
  const proto = HTMLDialogElement.prototype;
  if (!proto.showModal) {
    proto.showModal = function (this: HTMLDialogElement) {
      this.open = true;
    };
  }
  if (!proto.close) {
    proto.close = function (this: HTMLDialogElement) {
      this.open = false;
      this.dispatchEvent(new Event("close"));
    };
  }
});
afterEach(() => cleanup());

const openButton = () => screen.getByRole("button", { name: /open comments/i });

describe("CommentsSheet", () => {
  it("shows a comment button with the count, and keeps the sheet closed at first", () => {
    render(<CommentsSheet count={7}><p>inside</p></CommentsSheet>);
    expect(openButton()).toHaveTextContent("7");
    expect(openButton()).toHaveAccessibleName("Open comments (7)");
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  // Changed 2026-12-21 (owner): the button and sheet are used on desktop too (it was phone-only).
  it("is shown at every screen size (not hidden on desktop)", () => {
    render(<CommentsSheet count={0}><p>inside</p></CommentsSheet>);
    expect(openButton()).not.toHaveClass("lg:hidden");
  });

  it("is a bottom sheet on phones and a right-side panel on desktop", async () => {
    render(<CommentsSheet count={2}><p>inside</p></CommentsSheet>);
    await userEvent.click(openButton());
    const dialog = screen.getByRole("dialog");
    // Phone: pinned to the bottom edge, 85% of the screen tall.
    expect(dialog).toHaveClass("bottom-0", "h-[85dvh]");
    // Desktop (lg+): full height, pinned to the right edge, 440px wide.
    expect(dialog).toHaveClass("lg:right-0", "lg:h-dvh", "lg:w-[440px]");
  });

  it("opens a 'Comments' dialog holding its children when the button is pressed", async () => {
    render(<CommentsSheet count={2}><p>inside</p></CommentsSheet>);
    await userEvent.click(openButton());
    const dialog = screen.getByRole("dialog", { name: "Comments" });
    expect(dialog).toHaveTextContent("inside");
  });

  it("closes with the ✕ button", async () => {
    render(<CommentsSheet count={2}><p>inside</p></CommentsSheet>);
    await userEvent.click(openButton());
    await userEvent.click(screen.getByRole("button", { name: "Close comments" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("stays in sync when the browser closes it (Escape fires 'close'), so it can be reopened", async () => {
    render(<CommentsSheet count={2}><p>inside</p></CommentsSheet>);
    await userEvent.click(openButton());
    const dialog = screen.getByRole("dialog");
    (dialog as HTMLDialogElement).open = false; // what Escape does natively
    fireEvent(dialog, new Event("close"));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    await userEvent.click(openButton());
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  // Changed 2026-12-21 (review finding 4): a real click on the backdrop starts with a press there too, so the
  // test now sends both. A bare click event no longer counts, because the drag case below also ends in one.
  it("closes when a press starts and ends on the backdrop (the dialog element itself, outside the panel)", async () => {
    render(<CommentsSheet count={2}><p>inside</p></CommentsSheet>);
    await userEvent.click(openButton());
    const dialog = screen.getByRole("dialog");
    fireEvent.pointerDown(dialog); // target = the <dialog>, i.e. the backdrop area
    fireEvent.click(dialog);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  // Review finding 4: selecting text by dragging, with the drag ending past the panel, used to close it.
  it("stays open when a press starts inside the panel and ends on the backdrop (drag-select)", async () => {
    render(<CommentsSheet count={2}><p>inside</p></CommentsSheet>);
    await userEvent.click(openButton());
    const dialog = screen.getByRole("dialog");
    fireEvent.pointerDown(screen.getByText("inside"));
    fireEvent.click(dialog); // the browser reports the click on the <dialog> when the press ends outside the panel
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });

  it("does not close when clicking inside the panel", async () => {
    render(<CommentsSheet count={2}><p>inside</p></CommentsSheet>);
    await userEvent.click(openButton());
    await userEvent.click(screen.getByText("inside"));
    expect(screen.getByRole("dialog")).toBeInTheDocument();
  });
});
