import { describe, expect, it } from "vitest";
import { findActiveMention, insertMention, splitMentions } from "@/lib/mentions";

// Step 10, slice 3: text helpers behind the @username autocomplete. A "|" marks the caret in these examples.
const at = (marked: string) => ({ text: marked.replace("|", ""), caret: marked.indexOf("|") });

describe("findActiveMention: the tag being typed at the caret", () => {
  it.each([
    ["@bo|", { start: 0, query: "bo" }],
    ["hi @bob|", { start: 3, query: "bob" }],
    ["hi\n@bob|", { start: 3, query: "bob" }],
    ["(@bo|", { start: 1, query: "bo" }],
    ["@bo|bby", { start: 0, query: "bo" }], // only the part before the caret counts
  ])("%j is a tag", (marked, expected) => {
    const { text, caret } = at(marked);
    expect(findActiveMention(text, caret)).toEqual(expected);
  });

  it.each(["|", "bob|", "@|", "@b|", "@bob |", "@bob hi|", "me@bow|", "|@bob", `@${"x".repeat(21)}|`])("%j is not", (marked) => {
    const { text, caret } = at(marked);
    expect(findActiveMention(text, caret)).toBeNull();
  });
});

describe("insertMention: replaces the typed part with the picked name", () => {
  it.each([
    ["@bo|", "@Bobby |"],
    ["hi @bo| ok", "hi @Bobby |ok"], // reuses the space that is already there
    ["hi @bo|xx, ok", "hi @Bobby |, ok"], // the rest of the half-typed name goes too
  ])("%j becomes %j", (before, after) => {
    const { text, caret } = at(before);
    expect(insertMention(text, caret, "Bobby")).toEqual(at(after));
  });
});

describe("splitMentions: cuts a comment into plain text and tags, for showing tags in bold", () => {
  it("keeps every character, in order", () => {
    expect(splitMentions("hey @bob, and @cat!")).toEqual([
      { text: "hey ", isMention: false },
      { text: "@bob", isMention: true },
      { text: ", and ", isMention: false },
      { text: "@cat", isMention: true },
      { text: "!", isMention: false },
    ]);
  });

  it("does not mark emails or names that are too short", () => {
    expect(splitMentions("me@bowdoin.edu @ab")).toEqual([{ text: "me@bowdoin.edu @ab", isMention: false }]);
  });
});
