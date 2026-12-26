import { act, cleanup, render, screen, waitFor, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import StreakFlame from "@/components/streaks/StreakFlame";

// Step 8: the happy polar bear next to the avatar, with the streak number on its belly.
// Step 8.1: the tooltip shows only the current streak (+ a nudge); the number rolls and the bear pops
// when the streak goes up after a rating.
// Step 12, slice 8: in the top bar the bear becomes a flame with the number beside it. The words, the roll and
// the pop stay, so those tests are unchanged. The bear itself lives on in the History banner (StreakCard).

/** Mocks GET /api/users/me/streak with the given body, or a 500 when body is null. */
function mockStreak(body: unknown) {
  const fn = vi.fn(async () =>
    body === null
      ? { ok: false, status: 500, json: async () => ({ message: "Server error" }) }
      : { ok: true, status: 200, json: async () => body },
  );
  vi.stubGlobal("fetch", fn);
  return fn;
}

/**
 * jsdom has no Web Animations API: install a fake `element.animate` that records each call and lets
 * the test finish the animations by hand.
 */
function fakeAnimate() {
  const calls: { el: Element; keyframes: Keyframe[]; options: KeyframeAnimationOptions; cancel: ReturnType<typeof vi.fn> }[] = [];
  const finishers: (() => void)[] = [];
  const animate = vi.fn(function (this: Element, keyframes: Keyframe[], options: KeyframeAnimationOptions) {
    const cancel = vi.fn();
    calls.push({ el: this, keyframes, options, cancel });
    let resolve = () => {};
    const finished = new Promise<void>((r) => (resolve = r));
    finishers.push(() => resolve());
    return { finished, cancel } as unknown as Animation;
  });
  Object.defineProperty(Element.prototype, "animate", { value: animate, configurable: true, writable: true });
  return { animate, calls, finishAll: () => act(async () => finishers.splice(0).forEach((f) => f())) };
}

/** Pretends the user asked the OS for reduced motion (or not). */
function reducedMotion(on: boolean) {
  vi.stubGlobal("matchMedia", (q: string) => ({ matches: on && q.includes("reduce"), media: q, addEventListener() {}, removeEventListener() {} }));
}

beforeEach(() => {
  localStorage.setItem("authToken", "tok123");
  reducedMotion(false);
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  localStorage.clear();
  delete (Element.prototype as { animate?: unknown }).animate;
});

const bear = () => screen.findByRole("button", { name: /streak/i });
const hasScale = (k: Keyframe[]) => k.some((f) => String(f.transform ?? "").includes("scale"));
const hasSlide = (k: Keyframe[]) => k.some((f) => String(f.transform ?? "").includes("translate"));

describe("StreakFlame", () => {
  it("asks the API for the caller's streak with the saved token", async () => {
    const fetchMock = mockStreak({ current: 3, longest: 9, ratedToday: true });
    render(<StreakFlame refreshKey={0} />);
    await bear();
    const [url, init] = fetchMock.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toMatch(/\/api\/users\/me\/streak$/);
    expect(new Headers(init.headers).get("Authorization")).toBe("Bearer tok123");
  });

  it("is a flame with the number, not a bear: gold once you rated today", async () => {
    mockStreak({ current: 5, longest: 9, ratedToday: true });
    render(<StreakFlame refreshKey={0} />);
    const button = await bear();
    expect(within(button).getByTestId("streak-flame")).toHaveAttribute("aria-hidden", "true");
    // A solid pill, because a gold flame straight on the brick header blended in (owner, 2026-12-24).
    expect(within(button).getByTestId("streak-pill")).toHaveClass("bg-gold");
  });

  it("is gray until you rate today, also at 0, and turns gold after rating", async () => {
    mockStreak({ current: 0, longest: 3, ratedToday: false });
    const { unmount } = render(<StreakFlame refreshKey={0} />);
    const empty = await bear();
    expect(within(empty).getByTestId("streak-flame")).toBeInTheDocument();
    expect(within(empty).getByTestId("streak-pill")).not.toHaveClass("bg-gold");
    unmount();
    mockStreak({ current: 2, longest: 4, ratedToday: false });
    const { rerender } = render(<StreakFlame refreshKey={0} />);
    expect(within(await bear()).getByTestId("streak-pill")).not.toHaveClass("bg-gold");
    mockStreak({ current: 3, longest: 4, ratedToday: true });
    rerender(<StreakFlame refreshKey={1} />);
    await waitFor(async () => expect(within(await bear()).getByTestId("streak-pill")).toHaveClass("bg-gold"));
  });

  it("shows the current streak next to the flame and names only the current streak", async () => {
    mockStreak({ current: 5, longest: 9, ratedToday: true });
    render(<StreakFlame refreshKey={0} />);
    const button = await bear();
    expect(button).toHaveTextContent("5");
    expect(button).toHaveAccessibleName("5-day streak");
  });

  it("adds 'Rate today to keep it' when the streak is only alive thanks to yesterday", async () => {
    mockStreak({ current: 2, longest: 4, ratedToday: false });
    render(<StreakFlame refreshKey={0} />);
    expect(await bear()).toHaveAccessibleName("2-day streak. Rate today to keep it");
  });

  it("shows 0 and invites the user to start a streak when there is none", async () => {
    mockStreak({ current: 0, longest: 3, ratedToday: false });
    render(<StreakFlame refreshKey={0} />);
    const button = await bear();
    expect(button).toHaveTextContent("0");
    expect(button).toHaveAccessibleName("0-day streak. Rate a meal to start a streak");
  });

  it("shows the same message as a tooltip when tapped (no best streak there)", async () => {
    mockStreak({ current: 2, longest: 4, ratedToday: false });
    render(<StreakFlame refreshKey={0} />);
    await userEvent.click(await bear());
    const tip = screen.getByRole("tooltip");
    expect(tip).toHaveTextContent("2-day streak. Rate today to keep it");
    expect(tip).not.toHaveTextContent(/best/i);
  });

  it("shows nothing when the request fails", async () => {
    const fetchMock = mockStreak(null);
    const { container } = render(<StreakFlame refreshKey={0} />);
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(container).toBeEmptyDOMElement();
  });

  it("shows nothing when the response has the wrong shape", async () => {
    const fetchMock = mockStreak({ current: "lots" });
    const { container } = render(<StreakFlame refreshKey={0} />);
    await waitFor(() => expect(fetchMock).toHaveBeenCalled());
    expect(container).toBeEmptyDOMElement();
  });

  it("fetches again when refreshKey changes (after a rating is saved) and shows the new number", async () => {
    const fetchMock = mockStreak({ current: 2, longest: 2, ratedToday: false });
    const { rerender } = render(<StreakFlame refreshKey={0} />);
    expect(await bear()).toHaveTextContent("2");
    mockStreak({ current: 3, longest: 3, ratedToday: true });
    rerender(<StreakFlame refreshKey={1} />);
    await waitFor(async () => expect(await bear()).toHaveAccessibleName("3-day streak"));
    expect(fetchMock).toHaveBeenCalledTimes(1);
  });
});

describe("StreakFlame: animation when the streak goes up", () => {
  it("does not animate on the first load", async () => {
    const { animate } = fakeAnimate();
    mockStreak({ current: 5, longest: 5, ratedToday: true });
    render(<StreakFlame refreshKey={0} />);
    await bear();
    expect(animate).not.toHaveBeenCalled();
  });

  it("rolls the number (slide) and pops the bear (scale) when the streak goes up, then shows only the new number", async () => {
    const { calls, finishAll } = fakeAnimate();
    mockStreak({ current: 2, longest: 2, ratedToday: false });
    const { rerender } = render(<StreakFlame refreshKey={0} />);
    await bear();
    mockStreak({ current: 3, longest: 3, ratedToday: true });
    rerender(<StreakFlame refreshKey={1} />);
    await waitFor(() => expect(calls.some((c) => hasSlide(c.keyframes))).toBe(true));
    // While rolling, the old number is still drawn (it slides out as the new one slides in).
    expect(await bear()).toHaveTextContent("2");
    await finishAll();
    await waitFor(() => expect(calls.some((c) => hasScale(c.keyframes))).toBe(true));
    await finishAll();
    const button = await bear();
    expect(button).toHaveTextContent("3");
    expect(button).not.toHaveTextContent("2");
    expect(button).toHaveAccessibleName("3-day streak");
  });

  // Code review fix: without a held end state, the rolled group jumped back to its start as the roll ended,
  // flashing the OLD number in the middle of the belly until React re-rendered. The roll must hold its end
  // position (fill: forwards) and only be released (cancel) once the new number is drawn alone.
  it("holds the roll's end position and releases it only after the old number is gone", async () => {
    const { calls, finishAll } = fakeAnimate();
    mockStreak({ current: 2, longest: 2, ratedToday: false });
    const { rerender } = render(<StreakFlame refreshKey={0} />);
    const button = await bear();
    mockStreak({ current: 3, longest: 3, ratedToday: true });
    rerender(<StreakFlame refreshKey={1} />);
    await waitFor(() => expect(calls.some((c) => hasSlide(c.keyframes))).toBe(true));
    const roll = calls.find((c) => hasSlide(c.keyframes))!;
    expect(roll.options.fill).toBe("forwards");
    let textAtRelease: string | null = null;
    roll.cancel.mockImplementation(() => {
      textAtRelease = button.textContent;
    });
    await finishAll();
    await waitFor(() => expect(roll.cancel).toHaveBeenCalled());
    expect(textAtRelease).toBe("3");
  });

  it("does not animate when the streak stays the same (a second rating on the same day)", async () => {
    const { animate } = fakeAnimate();
    const fetchMock = mockStreak({ current: 3, longest: 3, ratedToday: true });
    const { rerender } = render(<StreakFlame refreshKey={0} />);
    await bear();
    rerender(<StreakFlame refreshKey={1} />);
    await waitFor(() => expect(fetchMock).toHaveBeenCalledTimes(2));
    expect(animate).not.toHaveBeenCalled();
  });

  it("does not animate when the streak goes down", async () => {
    const { animate } = fakeAnimate();
    mockStreak({ current: 3, longest: 3, ratedToday: true });
    const { rerender } = render(<StreakFlame refreshKey={0} />);
    await bear();
    mockStreak({ current: 2, longest: 3, ratedToday: false });
    rerender(<StreakFlame refreshKey={1} />);
    await waitFor(async () => expect(await bear()).toHaveTextContent("2"));
    expect(animate).not.toHaveBeenCalled();
  });

  it("skips the animation and just shows the new number when the user prefers reduced motion", async () => {
    reducedMotion(true);
    const { animate } = fakeAnimate();
    mockStreak({ current: 2, longest: 2, ratedToday: false });
    const { rerender } = render(<StreakFlame refreshKey={0} />);
    await bear();
    mockStreak({ current: 3, longest: 3, ratedToday: true });
    rerender(<StreakFlame refreshKey={1} />);
    await waitFor(async () => expect(await bear()).toHaveAccessibleName("3-day streak"));
    expect(await bear()).not.toHaveTextContent("2");
    expect(animate).not.toHaveBeenCalled();
  });

  it("just shows the new number in browsers without element.animate", async () => {
    mockStreak({ current: 2, longest: 2, ratedToday: false });
    const { rerender } = render(<StreakFlame refreshKey={0} />);
    await bear();
    mockStreak({ current: 3, longest: 3, ratedToday: true });
    rerender(<StreakFlame refreshKey={1} />);
    await waitFor(async () => expect(await bear()).toHaveTextContent("3"));
    expect(await bear()).not.toHaveTextContent("2");
  });
});
