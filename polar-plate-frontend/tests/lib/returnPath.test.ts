import { describe, expect, it } from "vitest";
import { safeReturnPath, withNext } from "@/lib/returnPath";

// Step 15, slice 1. `next` comes from the address bar, so anyone can put anything in it (open redirect).
describe("safeReturnPath", () => {
  it.each(["/people/u-ann", "/dashboard?tab=people", "/profile/notifications/m1#reply"])("accepts our own page %s", (path) => {
    expect(safeReturnPath(path)).toBe(path);
  });

  it.each([
    ["a full address", "https://evil.com/people/u-ann"],
    ["an address without the protocol", "//evil.com"],
    ["a backslash, which browsers read as a slash", "/\\evil.com"],
    ["a tab, which browsers remove", "/\t/evil.com"],
    ["dots that disappear and leave //evil.com", "/.//evil.com"],
    ["a script", "javascript:alert(1)"],
    ["a path without its first slash", "people/u-ann"],
    ["an empty value", ""],
    ["no value", null],
  ])("rejects %s", (_what, value) => {
    expect(safeReturnPath(value)).toBeNull();
  });

  // Otherwise logging in would show the login page again.
  it.each(["/login", "/login?next=/people/u-ann", "/register"])("rejects %s", (path) => {
    expect(safeReturnPath(path)).toBeNull();
  });
});

describe("withNext", () => {
  it("adds the page, encoded so that its own ? and & stay part of it", () => {
    const address = withNext("/login", "/dashboard?tab=people&x=1");
    expect(address.startsWith("/login?next=")).toBe(true);
    const params = new URL(address, "https://example.com").searchParams;
    expect([...params]).toEqual([["next", "/dashboard?tab=people&x=1"]]);
  });

  it.each(["//evil.com", null])("leaves the address plain for %s", (path) => {
    expect(withNext("/register", path)).toBe("/register");
  });
});
