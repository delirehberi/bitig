const HEADING_PATTERN = /^(#{1,6})\s+(.*)$/;
const UNORDERED_ITEM_PATTERN = /^\s*[-*]\s+(.*)$/;
const ORDERED_ITEM_PATTERN = /^\s*\d+\.\s+(.*)$/;
const BLOCKQUOTE_PATTERN = /^>\s?(.*)$/;
/** GFM delimiter row under a table header, e.g. `| --- | :-: |`. */
const TABLE_DELIMITER_PATTERN = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;
/** A pipe that is not escaped with a backslash, so `\|` stays inside its cell. */
const UNESCAPED_PIPE_PATTERN = /(?<!\\)\|/;

export type MarkdownBlock =
  | { readonly kind: "code"; readonly key: string; readonly code: string }
  | { readonly kind: "heading"; readonly key: string; readonly level: number; readonly text: string }
  | { readonly kind: "quote"; readonly key: string; readonly text: string }
  | { readonly kind: "ul" | "ol"; readonly key: string; readonly items: readonly string[] }
  | {
      readonly kind: "table";
      readonly key: string;
      readonly headers: readonly string[];
      readonly rows: readonly (readonly string[])[];
    }
  | { readonly kind: "paragraph"; readonly key: string; readonly text: string };

/** Splits one GFM table row into trimmed cells, dropping the optional outer pipes. */
function splitTableRow(line: string): string[] {
  const trimmed = line.trim().replace(/^\|/, "").replace(/\|$/, "");
  return trimmed.split(UNESCAPED_PIPE_PATTERN).map((cell) => cell.trim().replaceAll("\\|", "|"));
}

/** A table starts with a pipe row whose next line is a delimiter row with the same number of columns. */
function isTableStart(line: string, delimiter: string | undefined): boolean {
  if (!line.includes("|") || delimiter === undefined || !TABLE_DELIMITER_PATTERN.test(delimiter)) return false;
  return splitTableRow(line).length === splitTableRow(delimiter).length;
}

function collectPatternLines(
  lines: readonly string[],
  startIndex: number,
  pattern: RegExp,
): {
  readonly items: string[];
  readonly nextIndex: number;
} {
  const items: string[] = [];
  let i = startIndex;
  while (i < lines.length) {
    const match = pattern.exec(lines[i] ?? "");
    if (!match) break;
    items.push(match[1] ?? "");
    i++;
  }
  return { items, nextIndex: i };
}

function parseCodeBlock(
  lines: readonly string[],
  startIndex: number,
  keyIndex: number,
): {
  readonly block: MarkdownBlock;
  readonly nextIndex: number;
} {
  const codeLines: string[] = [];
  let i = startIndex + 1;
  while (i < lines.length && !(lines[i] ?? "").trimStart().startsWith("```")) {
    codeLines.push(lines[i] ?? "");
    i++;
  }
  if (i < lines.length) i++;
  return {
    block: { kind: "code", key: `code-${String(keyIndex)}`, code: codeLines.join("\n") },
    nextIndex: i,
  };
}

function parseTableBlock(
  lines: readonly string[],
  startIndex: number,
  keyIndex: number,
): {
  readonly block: MarkdownBlock;
  readonly nextIndex: number;
} {
  const headers = splitTableRow(lines[startIndex] ?? "");
  let i = startIndex + 2;
  const rows: string[][] = [];
  while (i < lines.length) {
    const rowLine = lines[i] ?? "";
    if (rowLine.trim() === "" || !rowLine.includes("|")) break;
    rows.push(splitTableRow(rowLine));
    i++;
  }
  return {
    block: { kind: "table", key: `table-${String(keyIndex)}`, headers, rows },
    nextIndex: i,
  };
}

function isBlockBoundary(lines: readonly string[], index: number): boolean {
  const current = lines[index] ?? "";
  return (
    current.trim() === "" ||
    current.trimStart().startsWith("```") ||
    HEADING_PATTERN.test(current) ||
    BLOCKQUOTE_PATTERN.test(current) ||
    UNORDERED_ITEM_PATTERN.test(current) ||
    ORDERED_ITEM_PATTERN.test(current) ||
    isTableStart(current, lines[index + 1])
  );
}

function parseParagraphBlock(
  lines: readonly string[],
  startIndex: number,
  keyIndex: number,
): {
  readonly block: MarkdownBlock;
  readonly nextIndex: number;
} {
  const paraLines: string[] = [];
  let i = startIndex;
  while (i < lines.length && !isBlockBoundary(lines, i)) {
    paraLines.push(lines[i] ?? "");
    i++;
  }
  return {
    block: { kind: "paragraph", key: `p-${String(keyIndex)}`, text: paraLines.join("\n") },
    nextIndex: i,
  };
}

function parsePatternBlock(
  lines: readonly string[],
  i: number,
  keyIndex: number,
): { readonly block: MarkdownBlock; readonly nextIndex: number } | null {
  const line = lines[i] ?? "";
  if (BLOCKQUOTE_PATTERN.test(line)) {
    const { items, nextIndex } = collectPatternLines(lines, i, BLOCKQUOTE_PATTERN);
    return { block: { kind: "quote", key: `quote-${String(keyIndex)}`, text: items.join("\n") }, nextIndex };
  }
  if (UNORDERED_ITEM_PATTERN.test(line)) {
    const { items, nextIndex } = collectPatternLines(lines, i, UNORDERED_ITEM_PATTERN);
    return { block: { kind: "ul", key: `ul-${String(keyIndex)}`, items }, nextIndex };
  }
  if (ORDERED_ITEM_PATTERN.test(line)) {
    const { items, nextIndex } = collectPatternLines(lines, i, ORDERED_ITEM_PATTERN);
    return { block: { kind: "ol", key: `ol-${String(keyIndex)}`, items }, nextIndex };
  }
  return null;
}

function parseNextBlock(
  lines: readonly string[],
  i: number,
  keyIndex: number,
): {
  readonly block: MarkdownBlock;
  readonly nextIndex: number;
} {
  const line = lines[i] ?? "";
  if (line.trimStart().startsWith("```")) return parseCodeBlock(lines, i, keyIndex);

  const headingMatch = HEADING_PATTERN.exec(line);
  if (headingMatch) {
    return {
      block: {
        kind: "heading",
        key: `h-${String(keyIndex)}`,
        level: headingMatch[1]?.length ?? 1,
        text: headingMatch[2] ?? "",
      },
      nextIndex: i + 1,
    };
  }
  const patternBlock = parsePatternBlock(lines, i, keyIndex);
  if (patternBlock !== null) return patternBlock;
  if (isTableStart(line, lines[i + 1])) return parseTableBlock(lines, i, keyIndex);
  return parseParagraphBlock(lines, i, keyIndex);
}

export function parseMarkdownBlocks(content: string): MarkdownBlock[] {
  const lines = content.split(/\r?\n/);
  const blocks: MarkdownBlock[] = [];
  let i = 0;
  let blockKey = 0;
  while (i < lines.length) {
    if ((lines[i] ?? "").trim() === "") {
      i++;
      continue;
    }
    const { block, nextIndex } = parseNextBlock(lines, i, blockKey++);
    blocks.push(block);
    i = nextIndex;
  }
  return blocks;
}
