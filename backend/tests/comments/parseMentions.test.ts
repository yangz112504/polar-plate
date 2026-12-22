import { describe, expect, it } from "vitest";
import { parseMentions } from "../../src/comments/parseMentions";

// Step 10, slice 2: finds the @usernames in a comment. Pure text work: whether the users exist is checked later.
describe("parseMentions", () => {
  it.each([
    ["at the start", "@bob try this", ["bob"]],
    ["in the middle", "hey @bob try this", ["bob"]],
    ["at the end", "try this @bob", ["bob"]],
    ["on a new line", "try this\n@bob", ["bob"]],
    ["followed by punctuation", "@bob, @cat! (@dan) @eve.", ["bob", "cat", "dan", "eve"]],
    ["followed by 's", "@bob's plate", ["bob"]],
    ["with digits, _ and -", "@polar_bear-07 hi", ["polar_bear-07"]],
    ["with the shortest and longest names", `@abc @${"x".repeat(20)}`, ["abc", "x".repeat(20)]],
  ])("finds a name %s", (_label, text, names) => {
    expect(parseMentions(text)).toEqual(names);
  });

  it.each([
    ["no tag at all", "great soup"],
    ["an email address", "write to me@bowdoin.edu"],
    ["a lone @", "meet @ noon"],
    ["a name that is too short", "@ab"],
    ["a name that is too long (it is not cut down to 20)", `@${"x".repeat(21)}`],
    ["an empty string", ""],
  ])("finds nothing in %s", (_label, text) => {
    expect(parseMentions(text)).toEqual([]);
  });

  it("lists each name once, in order of first appearance", () => {
    expect(parseMentions("@bob @ann @bob")).toEqual(["bob", "ann"]);
  });

  it("keeps upper and lower case, because usernames are case-sensitive", () => {
    expect(parseMentions("@Bob @bob")).toEqual(["Bob", "bob"]);
  });
});
