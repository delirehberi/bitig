/*
 * A small, dependency-free block parser for the docs Markdown subset: headings, paragraphs,
 * fenced code, nested lists, tables, horizontal rules, blockquotes, and GitHub-style callouts.
 * It produces plain data only; rendering happens in DocsMarkdown, so no HTML is ever injected.
 */

export type CalloutKind = "NOTE" | "TIP" | "IMPORTANT" | "WARNING";

interface DocsListItem {
  readonly text: string;
  /** A list nested under this item, if any. */
  readonly nested: DocsListBlock | null;
}

export interface DocsListBlock {
  readonly kind: "list";
  readonly ordered: boolean;
  readonly items: readonly DocsListItem[];
}

export type DocsBlock =
  | { readonly kind: "heading"; readonly level: number; readonly text: string }
  | { readonly kind: "paragraph"; readonly text: string }
  | { readonly kind: "code"; readonly language: string; readonly code: string }
  | DocsListBlock
  | { readonly kind: "table"; readonly headers: readonly string[]; readonly rows: readonly (readonly string[])[] }
  | { readonly kind: "callout"; readonly callout: CalloutKind; readonly blocks: readonly DocsBlock[] }
  | { readonly kind: "quote"; readonly blocks: readonly DocsBlock[] }
  | { readonly kind: "rule" };

const FENCE_PATTERN = /^```\s*([\w+-]*)\s*$/;
const FENCE_CLOSE_PATTERN = /^```\s*$/;
const HEADING_PATTERN = /^(#{1,6})\s+(.+?)\s*#*\s*$/;
const RULE_PATTERN = /^(?:-{3,}|\*{3,}|_{3,})\s*$/;
const QUOTE_PATTERN = /^>\s?(.*)$/;
const CALLOUT_PATTERN = /^\[!(NOTE|TIP|IMPORTANT|WARNING)\]\s*$/;
const LIST_ITEM_PATTERN = /^(\s*)([-*+]|\d+\.)\s+(.*)$/;
const TABLE_SEPARATOR_PATTERN = /^\|?\s*:?-{3,}:?\s*(\|\s*:?-{3,}:?\s*)*\|?\s*$/;
const TABLE_ROW_PREFIX = "|";
const TABLE_CELL_SEPARATOR = "|";
const ORDERED_MARKER_SUFFIX = ".";

interface ParseCursor {
  readonly lines: readonly string[];
  index: number;
}

function lineAt(cursor: ParseCursor, offset = 0): string {
  return cursor.lines[cursor.index + offset] ?? "";
}

function isTableStart(line: string, separator: string | undefined): boolean {
  return (
    line.trimStart().startsWith(TABLE_ROW_PREFIX) && separator !== undefined && TABLE_SEPARATOR_PATTERN.test(separator)
  );
}

/** Returns true for a line that starts a non-paragraph block, so paragraphs stop before it. */
function startsBlock(cursor: ParseCursor): boolean {
  const line = lineAt(cursor);
  return (
    FENCE_PATTERN.test(line) ||
    HEADING_PATTERN.test(line) ||
    RULE_PATTERN.test(line) ||
    QUOTE_PATTERN.test(line) ||
    LIST_ITEM_PATTERN.test(line) ||
    isTableStart(line, lineAt(cursor, 1))
  );
}

/** Splits `| a | b |` into trimmed cells, dropping the empty edges created by leading/trailing pipes. */
function splitTableRow(line: string): string[] {
  const trimmed = line.trim();
  const inner = trimmed.replace(/^\|/, "").replace(/\|$/, "");
  return inner.split(TABLE_CELL_SEPARATOR).map((cell) => cell.trim());
}

function parseFence(cursor: ParseCursor, language: string): DocsBlock {
  const body: string[] = [];
  cursor.index += 1;
  while (cursor.index < cursor.lines.length && !FENCE_CLOSE_PATTERN.test(lineAt(cursor))) {
    body.push(lineAt(cursor));
    cursor.index += 1;
  }
  cursor.index += 1;
  return { kind: "code", language, code: body.join("\n") };
}

function parseTable(cursor: ParseCursor): DocsBlock {
  const headers = splitTableRow(lineAt(cursor));
  const rows: string[][] = [];
  cursor.index += 2;
  while (cursor.index < cursor.lines.length && lineAt(cursor).trimStart().startsWith(TABLE_ROW_PREFIX)) {
    rows.push(splitTableRow(lineAt(cursor)));
    cursor.index += 1;
  }
  return { kind: "table", headers, rows };
}

function parseQuote(cursor: ParseCursor): DocsBlock {
  const inner: string[] = [];
  while (cursor.index < cursor.lines.length) {
    const match = QUOTE_PATTERN.exec(lineAt(cursor));
    if (!match) break;
    inner.push(match[1] ?? "");
    cursor.index += 1;
  }
  const calloutMatch = CALLOUT_PATTERN.exec(inner[0]?.trim() ?? "");
  if (calloutMatch) {
    return {
      kind: "callout",
      callout: calloutMatch[1] as CalloutKind,
      blocks: parseDocsBlocksFromLines(inner.slice(1)),
    };
  }
  return { kind: "quote", blocks: parseDocsBlocksFromLines(inner) };
}

interface ListItemLine {
  readonly indent: number;
  readonly ordered: boolean;
  readonly text: string;
}

function listItemOf(line: string): ListItemLine | null {
  const match = LIST_ITEM_PATTERN.exec(line);
  if (!match) return null;
  return {
    indent: (match[1] ?? "").length,
    ordered: (match[2] ?? "").endsWith(ORDERED_MARKER_SUFFIX),
    text: match[3] ?? "",
  };
}

function blankLinesAhead(cursor: ParseCursor): number {
  let offset = 0;
  while (cursor.index + offset < cursor.lines.length && lineAt(cursor, offset).trim() === "") {
    offset += 1;
  }
  return offset;
}

/** Skips blank lines only when the next content line is another item of this list. */
function nextListItemAt(cursor: ParseCursor, baseIndent: number, ordered: boolean): ListItemLine | null {
  const offset = blankLinesAhead(cursor);
  const item = listItemOf(lineAt(cursor, offset));
  if (item?.indent !== baseIndent || item.ordered !== ordered) return null;
  cursor.index += offset;
  return item;
}

/** Parses one list level: items at `baseIndent`, with deeper list lines nested under the previous item. */
function parseList(cursor: ParseCursor, first: ListItemLine): DocsListBlock {
  const items: DocsListItem[] = [];
  let item: ListItemLine | null = first;
  while (item !== null) {
    cursor.index += 1;
    items.push({ text: item.text, nested: parseNestedList(cursor, item.indent) });
    item = nextListItemAt(cursor, first.indent, first.ordered);
  }
  return { kind: "list", ordered: first.ordered, items };
}

function parseNestedList(cursor: ParseCursor, parentIndent: number): DocsListBlock | null {
  const deeper = listItemOf(lineAt(cursor));
  if (!deeper || deeper.indent <= parentIndent) return null;
  return parseList(cursor, deeper);
}

function parseParagraph(cursor: ParseCursor): DocsBlock {
  const parts: string[] = [lineAt(cursor).trim()];
  cursor.index += 1;
  while (cursor.index < cursor.lines.length && lineAt(cursor).trim() !== "" && !startsBlock(cursor)) {
    parts.push(lineAt(cursor).trim());
    cursor.index += 1;
  }
  return { kind: "paragraph", text: parts.join(" ") };
}

function parseHeading(cursor: ParseCursor): DocsBlock | null {
  const match = HEADING_PATTERN.exec(lineAt(cursor));
  if (!match) return null;
  cursor.index += 1;
  return { kind: "heading", level: (match[1] ?? "").length, text: match[2] ?? "" };
}

function parseFencedOrRule(cursor: ParseCursor): DocsBlock | null {
  const fence = FENCE_PATTERN.exec(lineAt(cursor));
  if (fence) return parseFence(cursor, fence[1] ?? "");
  if (!RULE_PATTERN.test(lineAt(cursor))) return null;
  cursor.index += 1;
  return { kind: "rule" };
}

function parseStructuredBlock(cursor: ParseCursor): DocsBlock | null {
  const line = lineAt(cursor);
  const item = listItemOf(line);
  if (item) return parseList(cursor, item);
  if (isTableStart(line, lineAt(cursor, 1))) return parseTable(cursor);
  if (QUOTE_PATTERN.test(line)) return parseQuote(cursor);
  return parseHeading(cursor) ?? parseFencedOrRule(cursor);
}

function parseDocsBlocksFromLines(lines: readonly string[]): DocsBlock[] {
  const cursor: ParseCursor = { lines, index: 0 };
  const blocks: DocsBlock[] = [];
  while (cursor.index < cursor.lines.length) {
    if (lineAt(cursor).trim() === "") {
      cursor.index += 1;
      continue;
    }
    blocks.push(parseStructuredBlock(cursor) ?? parseParagraph(cursor));
  }
  return blocks;
}

/** Parses a Markdown body (frontmatter already stripped) into renderable blocks. */
export function parseDocsBlocks(markdown: string): readonly DocsBlock[] {
  return parseDocsBlocksFromLines(markdown.split(/\r?\n/));
}
