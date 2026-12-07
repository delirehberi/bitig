import type { StorageProvider } from "@bitig/core";
import { useContext } from "react";
import { TaskMentionsContext, type MentionResolver } from "../domain/task-mentions";
import { useLocationHref } from "../routing/router";
import { AttachmentStorageContext, HEADING_CLASSES } from "./markdown/markdown-utils";
import { MarkdownInline } from "./markdown/MarkdownInline";
import { parseMarkdownBlocks, type MarkdownBlock } from "./markdown/parse-blocks";

interface MarkdownProps {
  readonly content: string;
  readonly className?: string;
  readonly storage?: StorageProvider | undefined;
}

function MarkdownTableRow({
  blockKey,
  headers,
  row,
  rowIndex,
  locationHref,
  resolve,
}: {
  readonly blockKey: string;
  readonly headers: readonly string[];
  readonly row: readonly string[];
  readonly rowIndex: number;
  readonly locationHref: string;
  readonly resolve: MentionResolver | undefined;
}) {
  return (
    <tr>
      {headers.map((_, col) => {
        const cellKey = `${blockKey}-r-${String(rowIndex)}-${String(col)}`;
        return (
          <td key={cellKey} className="border border-rule px-2 py-1 align-top text-ink">
            <MarkdownInline text={row[col] ?? ""} keyPrefix={cellKey} locationHref={locationHref} resolve={resolve} />
          </td>
        );
      })}
    </tr>
  );
}

function MarkdownTableBlock({
  block,
  locationHref,
  resolve,
}: {
  readonly block: Extract<MarkdownBlock, { kind: "table" }>;
  readonly locationHref: string;
  readonly resolve: MentionResolver | undefined;
}) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full border-collapse text-left text-xs">
        <thead>
          <tr>
            {block.headers.map((header, col) => {
              const headerKey = `${block.key}-h-${String(col)}`;
              return (
                <th
                  key={headerKey}
                  scope="col"
                  className="border border-rule bg-paper-2 px-2 py-1 font-semibold text-ink"
                >
                  <MarkdownInline text={header} keyPrefix={headerKey} locationHref={locationHref} resolve={resolve} />
                </th>
              );
            })}
          </tr>
        </thead>
        <tbody>
          {block.rows.map((row, rowIndex) => (
            <MarkdownTableRow
              key={`${block.key}-r-${String(rowIndex)}`}
              blockKey={block.key}
              headers={block.headers}
              row={row}
              rowIndex={rowIndex}
              locationHref={locationHref}
              resolve={resolve}
            />
          ))}
        </tbody>
      </table>
    </div>
  );
}

function MarkdownListBlock({
  block,
  locationHref,
  resolve,
}: {
  readonly block: Extract<MarkdownBlock, { kind: "ul" | "ol" }>;
  readonly locationHref: string;
  readonly resolve: MentionResolver | undefined;
}) {
  const items = block.items.map((item, idx) => {
    const itemKey = `${block.key}-${String(idx)}`;
    return (
      <li key={itemKey}>
        <MarkdownInline text={item} keyPrefix={itemKey} locationHref={locationHref} resolve={resolve} />
      </li>
    );
  });
  return block.kind === "ul" ? (
    <ul className="m-0 list-disc space-y-1 pl-5">{items}</ul>
  ) : (
    <ol className="m-0 list-decimal space-y-1 pl-5">{items}</ol>
  );
}

function MarkdownBlockView({
  block,
  locationHref,
  resolve,
}: {
  readonly block: MarkdownBlock;
  readonly locationHref: string;
  readonly resolve: MentionResolver | undefined;
}) {
  switch (block.kind) {
    case "code":
      return (
        <pre className="m-0 overflow-x-auto rounded-md border border-rule bg-paper-2 p-2.5 font-mono text-xs text-ink">
          <code>{block.code}</code>
        </pre>
      );
    case "heading": {
      const headingClass = HEADING_CLASSES[block.level] ?? HEADING_CLASSES[3];
      return (
        <p role="heading" aria-level={block.level} className={headingClass}>
          <MarkdownInline text={block.text} keyPrefix={block.key} locationHref={locationHref} resolve={resolve} />
        </p>
      );
    }
    case "quote":
      return (
        <blockquote className="m-0 border-l-2 border-rule-strong pl-3 italic text-ink-2 whitespace-pre-wrap">
          <MarkdownInline text={block.text} keyPrefix={block.key} locationHref={locationHref} resolve={resolve} />
        </blockquote>
      );
    case "ul":
    case "ol":
      return <MarkdownListBlock block={block} locationHref={locationHref} resolve={resolve} />;
    case "table":
      return <MarkdownTableBlock block={block} locationHref={locationHref} resolve={resolve} />;
    case "paragraph":
      return (
        <p className="m-0 whitespace-pre-wrap">
          <MarkdownInline text={block.text} keyPrefix={block.key} locationHref={locationHref} resolve={resolve} />
        </p>
      );
  }
}

/**
 * Safe, zero-dependency Markdown renderer. Emits React elements directly and
 * never touches innerHTML, while restricting links to http(s) and mailto.
 */
export function Markdown({ content, className = "text-sm text-ink-2", storage }: MarkdownProps) {
  const resolve = useContext(TaskMentionsContext);
  const contextStorage = useContext(AttachmentStorageContext);
  const effectiveStorage = storage ?? contextStorage;
  const locationHref = useLocationHref();
  const blocks: readonly MarkdownBlock[] = parseMarkdownBlocks(content);

  const rendered = (
    <div className={`flex flex-col gap-2 ${className}`}>
      {blocks.map((block) => (
        <MarkdownBlockView key={block.key} block={block} locationHref={locationHref} resolve={resolve} />
      ))}
    </div>
  );
  return effectiveStorage ? (
    <AttachmentStorageContext.Provider value={effectiveStorage}>{rendered}</AttachmentStorageContext.Provider>
  ) : (
    rendered
  );
}

/** One line of inline Markdown (code, links, emphasis, task mentions) without block structure. */
export function InlineMarkdown({ text }: { readonly text: string }) {
  const resolve = useContext(TaskMentionsContext);
  const locationHref = useLocationHref();
  return <MarkdownInline text={text} keyPrefix="inline" locationHref={locationHref} resolve={resolve} />;
}
