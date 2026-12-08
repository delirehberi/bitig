import { describe, expect, it } from "vitest";
import { parseDocsBlocks } from "./parse-blocks";

describe("parseDocsBlocks", () => {
  it("keeps fenced code verbatim, including Markdown-looking lines", () => {
    const blocks = parseDocsBlocks("```bash\n## not a heading\n- not a list\n```\n\nAfter");
    expect(blocks).toEqual([
      { kind: "code", language: "bash", code: "## not a heading\n- not a list" },
      { kind: "paragraph", text: "After" },
    ]);
  });

  it("nests lists by indentation and keeps item order", () => {
    const blocks = parseDocsBlocks("- one\n  - one.a\n  - one.b\n- two");
    expect(blocks).toEqual([
      {
        kind: "list",
        ordered: false,
        items: [
          {
            text: "one",
            nested: {
              kind: "list",
              ordered: false,
              items: [
                { text: "one.a", nested: null },
                { text: "one.b", nested: null },
              ],
            },
          },
          { text: "two", nested: null },
        ],
      },
    ]);
  });

  it("keeps a list together across a blank line between its items", () => {
    const blocks = parseDocsBlocks("1. first\n\n2. second");
    expect(blocks).toHaveLength(1);
    expect(blocks[0]).toMatchObject({ kind: "list", ordered: true, items: [{ text: "first" }, { text: "second" }] });
  });

  it("parses GitHub-style callouts and leaves plain blockquotes alone", () => {
    const blocks = parseDocsBlocks("> [!WARNING]\n> Back up first.\n\n> Plain quote");
    expect(blocks).toEqual([
      { kind: "callout", callout: "WARNING", blocks: [{ kind: "paragraph", text: "Back up first." }] },
      { kind: "quote", blocks: [{ kind: "paragraph", text: "Plain quote" }] },
    ]);
  });

  it("parses tables and horizontal rules", () => {
    const blocks = parseDocsBlocks("| Name | Role |\n| --- | --- |\n| ada | admin |\n\n---");
    expect(blocks).toEqual([{ kind: "table", headers: ["Name", "Role"], rows: [["ada", "admin"]] }, { kind: "rule" }]);
  });

  it("treats a pipe-led line without a separator row as a paragraph and always advances", () => {
    expect(parseDocsBlocks("| not a table")).toEqual([{ kind: "paragraph", text: "| not a table" }]);
  });

  it("reads heading levels and keeps unterminated fences as code to the end", () => {
    expect(parseDocsBlocks("## Title\n```\nopen")).toEqual([
      { kind: "heading", level: 2, text: "Title" },
      { kind: "code", language: "", code: "open" },
    ]);
  });
});
