import { afterEach, beforeEach, expect, it, vi } from "vitest";

// SystemDesign.md #62: the backend's address is read in one place, from NEXT_PUBLIC_API_URL.
const fetchMock = vi.fn(async (_url: string, _init?: RequestInit) => ({ ok: true, status: 200, json: async () => ({}) }));
beforeEach(() => {
  vi.resetModules(); // the address is read once, when the module loads
  vi.stubGlobal("fetch", fetchMock);
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  fetchMock.mockClear();
});

it.each(["https://api.example.com", "https://api.example.com/"])("authFetch sends a path to the backend at %s", async (address) => {
  vi.stubEnv("NEXT_PUBLIC_API_URL", address);
  const { authFetch } = await import("@/lib/authFetch");
  await authFetch("/api/friends");
  expect(fetchMock.mock.calls[0][0]).toBe("https://api.example.com/api/friends");
});
