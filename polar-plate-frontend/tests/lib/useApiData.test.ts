import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { useApiData } from "@/lib/useApiData";

// SystemDesign.md #62: one hook for "load this when the component appears".
/** Fake server whose answers are released by hand, to control the order they arrive in. */
function heldServer() {
  const answers: Array<(status: number, body: object) => Promise<void>> = [];
  const fn = vi.fn((_url: string) => new Promise((resolve) => {
    answers.push((status, body) => act(async () => resolve({ ok: status < 400, status, json: async () => body })));
  }));
  vi.stubGlobal("fetch", fn);
  return { fn, answers };
}
beforeEach(() => {
  vi.spyOn(console, "error").mockImplementation(() => {});
});
afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

it("has no data until the answer arrives", async () => {
  const { answers } = heldServer();
  const { result } = renderHook(() => useApiData<{ n: number }>("/api/x"));
  expect(result.current).toMatchObject({ data: null, failed: false });
  await answers[0](200, { n: 1 });
  expect(result.current).toMatchObject({ data: { n: 1 }, failed: false });
});

it("says so when the server refuses", async () => {
  const { answers } = heldServer();
  const { result } = renderHook(() => useApiData("/api/x"));
  await answers[0](500, { message: "boom" });
  expect(result.current).toMatchObject({ data: null, failed: true });
});

it("counts an answer that parse can't read as failed", async () => {
  const { answers } = heldServer();
  const parse = () => null;
  const { result } = renderHook(() => useApiData("/api/x", { parse }));
  await answers[0](200, {});
  expect(result.current).toMatchObject({ data: null, failed: true });
});

it("loads again when refreshKey changes, and drops the older answer if it comes last", async () => {
  const { fn, answers } = heldServer();
  const { result, rerender } = renderHook(({ k }) => useApiData<{ n: number }>("/api/x", { refreshKey: k }), { initialProps: { k: 0 } });
  rerender({ k: 1 });
  await waitFor(() => expect(fn).toHaveBeenCalledTimes(2));
  await answers[1](200, { n: 2 });
  await answers[0](200, { n: 1 });
  expect(result.current.data).toEqual({ n: 2 });
});

it("lets the component change what it loaded", async () => {
  const { answers } = heldServer();
  const { result } = renderHook(() => useApiData<{ n: number }>("/api/x"));
  await answers[0](200, { n: 1 });
  act(() => result.current.setData((d) => d && { n: d.n + 1 }));
  expect(result.current.data).toEqual({ n: 2 });
});
