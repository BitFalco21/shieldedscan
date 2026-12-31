import { describe, expect, it } from "vitest";
import { splitBlocks, splitOpening } from "../answer-blocks";

describe("splitBlocks", () => {
  it("separates paragraphs on blank lines and joins a paragraph's lines with a space", () => {
    expect(splitBlocks("one\ntwo\n\nthree")).toEqual([
      { kind: "para", text: "one two" },
      { kind: "para", text: "three" },
    ]);
  });

  it("collects `-` and `*` bullets into one list", () => {
    expect(splitBlocks("- a\n* b")).toEqual([{ kind: "list", items: ["a", "b"] }]);
  });

  it("needs a delimiter row before a line with pipes becomes a table", () => {
    expect(splitBlocks("a | b")).toEqual([{ kind: "para", text: "a | b" }]);
  });

  it("pads short rows to the header and right-aligns all-numeric columns", () => {
    const [table] = splitBlocks("| day | txs |\n|---|---|\n| Mon | 1,200 |\n| Tue |");
    expect(table).toEqual({
      kind: "table",
      header: ["day", "txs"],
      rows: [
        ["Mon", "1,200"],
        ["Tue", ""],
      ],
      align: ["left", "right"],
    });
  });

  it("renders a heading marker as plain paragraph text", () => {
    expect(splitBlocks("## Title")).toEqual([{ kind: "para", text: "Title" }]);
  });
});

describe("splitOpening", () => {
  it("cuts after the opening paragraph and loses nothing", () => {
    expect(splitOpening("The pools\nmoved.\n\n- one\n- two\n\nend")).toEqual({
      opening: "The pools\nmoved.",
      rest: "- one\n- two\n\nend",
    });
  });

  it.each([
    ["a sentence under a title", "## Pools\n\nThey moved.\n\nMore.", "## Pools\n\nThey moved."],
    ["a bold title", "**Pools**\n\nThey moved.\n\nMore.", "**Pools**\n\nThey moved."],
    ["a bold sentence, which is no title", "**They moved.**\n\nMore.", "**They moved.**"],
    ["the list a colon introduces", "**Now:**\n\n- a\n- b\n\nMore.", "**Now:**\n\n- a\n- b"],
    ["a list spaced out", "1. a\n\n2. b\n\nMore.", "1. a\n\n2. b"],
    ["a list under the first line", "Pools\n- a\n\nMore.", "Pools\n- a"],
    ["Windows line ends", "They moved.\r\n\r\nMore.", "They moved."],
  ])("keeps the opening whole: %s", (_, text, opening) => {
    expect(splitOpening(text)).toEqual({ opening, rest: "More." });
  });

  it.each([
    ["one paragraph", "Only this."],
    ["nothing after it", "Only this.\n\n  \n"],
    ["a colon and its list alone", "Now:\n\n- a"],
    ["no text", ""],
  ])("does not cut %s", (_, text) => {
    expect(splitOpening(text)).toBeNull();
  });
});
