import type { DocsHeading } from "virtual:bitig-docs-manifest";
import { CodeBlock } from "./CodeBlock";
import { renderInline } from "./DocsInline";
import { parseDocsBlocks, type CalloutKind, type DocsBlock, type DocsListBlock } from "./parse-blocks";

const CALLOUT_LABELS: Readonly<Record<CalloutKind, string>> = {
  NOTE: "Note",
  TIP: "Tip",
  IMPORTANT: "Important",
  WARNING: "Warning",
};

const ANCHORED_HEADING_LEVELS: ReadonlySet<number> = new Set([2, 3]);

interface DocsMarkdownProps {
  /** Markdown body with frontmatter stripped. */
  readonly body: string;
  /** Outline headings from the docs loader; h2/h3 blocks take their IDs from these in document order. */
  readonly headings: readonly DocsHeading[];
}

/**
 * Maps each anchored (h2/h3) top-level block index to the heading ID the docs loader generated.
 * The loader and the parser both skip fenced code, so the n-th heading block is the n-th outline entry.
 */
function headingIdsByBlockIndex(blocks: readonly DocsBlock[], headings: readonly DocsHeading[]): Map<number, string> {
  const ids = new Map<number, string>();
  let headingIndex = 0;
  blocks.forEach((block, blockIndex) => {
    if (block.kind !== "heading" || !ANCHORED_HEADING_LEVELS.has(block.level)) return;
    const heading = headings[headingIndex];
    headingIndex += 1;
    if (heading !== undefined) ids.set(blockIndex, heading.id);
  });
  return ids;
}

function HeadingBlock({
  level,
  text,
  id,
}: {
  readonly level: number;
  readonly text: string;
  readonly id?: string | undefined;
}) {
  if (id === undefined) {
    const Tag = level <= 2 ? "h2" : "h3";
    return <Tag className="mt-10 scroll-mt-24 text-xl font-bold tracking-tight text-ink">{renderInline(text)}</Tag>;
  }
  const Tag = level === 2 ? "h2" : "h3";
  const sizeClass = level === 2 ? "mt-12 text-2xl" : "mt-8 text-lg";
  return (
    <Tag id={id} className={`group ${sizeClass} scroll-mt-24 font-bold tracking-tight text-ink`}>
      {renderInline(text)}
      <a
        href={`#${id}`}
        aria-label={`Link to ${text}`}
        className="ml-2 text-ink-3 opacity-0 transition-opacity group-hover:opacity-100 focus-visible:opacity-100 focus-visible:outline-focus"
      >
        #
      </a>
    </Tag>
  );
}

function ListBlock({ list }: { readonly list: DocsListBlock }) {
  const Tag = list.ordered ? "ol" : "ul";
  const markerClass = list.ordered ? "list-decimal" : "list-disc";
  return (
    <Tag className={`my-3 space-y-1.5 pl-6 leading-7 ${markerClass}`}>
      {list.items.map((item, index) => (
        <li key={index}>
          {renderInline(item.text)}
          {item.nested && <ListBlock list={item.nested} />}
        </li>
      ))}
    </Tag>
  );
}

function TableBlock({
  headers,
  rows,
}: {
  readonly headers: readonly string[];
  readonly rows: readonly (readonly string[])[];
}) {
  return (
    <div className="my-5 overflow-x-auto rounded-md border border-rule">
      <table className="w-full border-collapse text-left text-sm">
        <thead className="bg-paper-2">
          <tr>
            {headers.map((header, index) => (
              <th key={index} scope="col" className="border-b border-rule px-3 py-2 font-semibold text-ink">
                {renderInline(header)}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((row, rowIndex) => (
            <tr key={rowIndex} className="border-b border-rule last:border-b-0">
              {row.map((cell, cellIndex) => (
                <td key={cellIndex} className="px-3 py-2 align-top text-ink-2">
                  {renderInline(cell)}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function CalloutBlock({ callout, blocks }: { readonly callout: CalloutKind; readonly blocks: readonly DocsBlock[] }) {
  return (
    <aside aria-label={CALLOUT_LABELS[callout]} className="my-5 rounded-md border-l-2 border-ink bg-paper-2 px-4 py-3">
      <p className="font-mono text-[11px] font-semibold uppercase tracking-wide text-ink-3">
        {CALLOUT_LABELS[callout]}
      </p>
      <BlockList blocks={blocks} />
    </aside>
  );
}

/** Renders one block; `id` is only set for top-level h2/h3 headings. */
function DocsBlockView({ block, id }: { readonly block: DocsBlock; readonly id?: string | undefined }) {
  switch (block.kind) {
    case "heading":
      return <HeadingBlock level={block.level} text={block.text} id={id} />;
    case "paragraph":
      return <p className="my-3 leading-7 text-ink-2">{renderInline(block.text)}</p>;
    case "code":
      return <CodeBlock language={block.language} code={block.code} />;
    case "list":
      return <ListBlock list={block} />;
    case "table":
      return <TableBlock headers={block.headers} rows={block.rows} />;
    case "callout":
      return <CalloutBlock callout={block.callout} blocks={block.blocks} />;
    case "quote":
      return (
        <blockquote className="my-5 border-l-2 border-rule pl-4 text-ink-2">
          <BlockList blocks={block.blocks} />
        </blockquote>
      );
    case "rule":
      return <hr className="my-10 border-rule" />;
  }
}

function BlockList({ blocks }: { readonly blocks: readonly DocsBlock[] }) {
  return (
    <>
      {blocks.map((block, index) => (
        <DocsBlockView key={index} block={block} />
      ))}
    </>
  );
}

/** Renders a docs page body as Hallmark prose. Every node is a React element; no HTML strings are injected. */
export function DocsMarkdown({ body, headings }: DocsMarkdownProps) {
  const blocks = parseDocsBlocks(body);
  const ids = headingIdsByBlockIndex(blocks, headings);
  return (
    <div>
      {blocks.map((block, index) => (
        <DocsBlockView key={index} block={block} id={ids.get(index)} />
      ))}
    </div>
  );
}
