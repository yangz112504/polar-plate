import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { authFetch } from "@/lib/authFetch";

/** Replaces window.location (a profile page) with a stub so a redirect can be observed instead of performed. */
function stubLocation() {
  const assign = vi.fn();
  Object.defineProperty(window, "location", { value: { assign, pathname: "/people/u-ann", search: "?x=1", hash: "" }, configurable: true, writable: true });
  return assign;
}
/** Mocks fetch with one response. */
function mockFetch(status: number) {
  const fn = vi.fn(async (_url: string, _init?: RequestInit) => ({ ok: status < 400, status, json: async () => ({}) }));
  vi.stubGlobal("fetch", fn);
  return fn;
}

beforeEach(() => localStorage.setItem("authToken", "tok123"));
afterEach(() => {
  vi.unstubAllGlobals();
  localStorage.clear();
});

describe("authFetch", () => {
  it("sends the saved token as a Bearer header and keeps the caller's other options", async () => {
    stubLocation();
    const fn = mockFetch(200);
    await authFetch("/x", { method: "POST", headers: { "Content-Type": "application/json" }, body: "{}" });
    const [url, init] = fn.mock.calls[0];
    expect(url).toBe("/x");
    expect(init!.method).toBe("POST");
    expect(init!.body).toBe("{}");
    expect(init!.headers).toMatchObject({ "Content-Type": "application/json", Authorization: "Bearer tok123" });
  });

  it("returns the response untouched when it is fine", async () => {
    const assign = stubLocation();
    mockFetch(200);
    const res = await authFetch("/x");
    expect(res.status).toBe(200);
    expect(localStorage.getItem("authToken")).toBe("tok123");
    expect(assign).not.toHaveBeenCalled();
  });

  // 403 from a protected route means the token was revoked (password changed elsewhere) or expired.
  it("on 403 removes the token and sends the user to /login, remembering the page", async () => {
    const assign = stubLocation();
    mockFetch(403);
    const res = await authFetch("/x");
    expect(res.status).toBe(403);
    expect(localStorage.getItem("authToken")).toBeNull();
    expect(assign).toHaveBeenCalledWith(`/login?next=${encodeURIComponent("/people/u-ann?x=1")}`);
  });

  it.each([400, 401, 404, 409, 429, 500])("does not log out on %i", async (status) => {
    const assign = stubLocation();
    mockFetch(status);
    await authFetch("/x");
    expect(localStorage.getItem("authToken")).toBe("tok123");
    expect(assign).not.toHaveBeenCalled();
  });

  it("lets a network error through and keeps the token", async () => {
    const assign = stubLocation();
    vi.stubGlobal("fetch", vi.fn(async () => { throw new Error("offline"); }));
    await expect(authFetch("/x")).rejects.toThrow("offline");
    expect(localStorage.getItem("authToken")).toBe("tok123");
    expect(assign).not.toHaveBeenCalled();
  });
});

// From /code-review: a slow request sent before a password change must not throw away the new token.
describe("a 403 for an outdated token", () => {
  it("keeps the newer token that was saved while the request was on its way", async () => {
    localStorage.setItem("authToken", "old");
    vi.stubGlobal("fetch", async () => {
      localStorage.setItem("authToken", "new"); // the password form saved a fresh token meanwhile
      return { ok: false, status: 403, json: async () => ({}) };
    });
    const res = await authFetch("/api/x");
    expect(res.status).toBe(403);
    expect(localStorage.getItem("authToken")).toBe("new");
  });
});

// SystemDesign.md #60: the server renews a login by sending a new token along with a normal answer.
describe("authFetch: renewed login", () => {
  /** A token the browser can read (its signature is never checked there). `n` makes tokens of one user differ. */
  const tokenOf = (userId: string, n: number) => `x.${btoa(JSON.stringify({ userId, n }))}.x`;
  const current = tokenOf("ann", 1);
  const renewed = tokenOf("ann", 2);
  beforeEach(() => localStorage.setItem("authToken", current));

  /** Mocks one good response that carries a new token; `meanwhile` runs while the request is on its way. */
  function mockRenewal(meanwhile: () => void = () => {}, token = renewed) {
    vi.stubGlobal("fetch", vi.fn(async () => {
      meanwhile();
      return new Response("{}", { status: 200, headers: { "X-Renewed-Token": token } });
    }));
  }

  it("saves the new token", async () => {
    mockRenewal();
    await authFetch("/x");
    expect(localStorage.getItem("authToken")).toBe(renewed);
  });

  it.each([
    ["another user's token", tokenOf("bob", 1)],
    ["something that isn't a token", "garbage"],
  ])("never saves %s", async (_label, token) => {
    mockRenewal(undefined, token);
    await authFetch("/x");
    expect(localStorage.getItem("authToken")).toBe(current);
  });

  it("never uses the browser's cache, which could hold the answer to someone who was logged in before", async () => {
    const fn = mockFetch(200);
    await authFetch("/x", { cache: "force-cache" });
    expect(fn.mock.calls[0][1]).toMatchObject({ cache: "no-store" });
  });

  it("doesn't log someone back in who logged out meanwhile", async () => {
    mockRenewal(() => localStorage.removeItem("authToken"));
    await authFetch("/x");
    expect(localStorage.getItem("authToken")).toBeNull();
  });

  it("doesn't replace a newer token, e.g. after a password change", async () => {
    mockRenewal(() => localStorage.setItem("authToken", "newer"));
    await authFetch("/x");
    expect(localStorage.getItem("authToken")).toBe("newer");
  });
});
