import { describe, expect, it } from "vitest";
import { hideMentions, parseMentions } from "../../src/comments/parseMentions";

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

// Step 20: the export promises "no names", so hiding is broader than tagging: it also hides an @name nobody could be
// tagged by. Older accounts can have names today's rule refuses.
describe("hideMentions", () => {
  it.each([
    ["a normal tag", "hey @bob try this", "hey @student try this"],
    ["a name with a dot, all of it", "@joe.smith cut the line", "@student cut the line"],
    ["a name that is too short to tag", "ask @Al", "ask @student"],
    ["a name that is too long to tag", `@${"x".repeat(25)} hi`, "@student hi"],
    ["a name with an accent", "@josé hi", "@student hi"],
    ["a name after a dash or underscore", "thanks -@bob and _@cat_", "thanks -@student and _@student"],
    ["two names typed together", "@joe.smith@al hi", "@student hi"],
  ])("hides %s", (_label, text, hidden) => {
    expect(hideMentions(text)).toBe(hidden);
  });

  it("keeps the punctuation after a name", () => {
    expect(hideMentions("@bob, @cat! (@dan) @eve.")).toBe("@student, @student! (@student) @student.");
  });

  it.each([
    ["an email address", "write to me@bowdoin.edu"],
    ["a lone @", "meet @ noon"],
    ["no tag at all", "great soup"],
  ])("leaves %s alone", (_label, text) => {
    expect(hideMentions(text)).toBe(text);
  });
});
