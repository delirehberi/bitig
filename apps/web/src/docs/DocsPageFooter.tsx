import type { DocsNavItem, DocsPageContent, DocsVersionNavigation } from "virtual:bitig-docs-manifest";
import { Link } from "../routing/Link";
import { editOnGithubHref, neighbourPages } from "./docs-navigation";
import { useCopyFeedback, type CopyState } from "./use-copy-feedback";

const COPY_MARKDOWN_LABELS: Readonly<Record<CopyState, string>> = {
  idle: "Copy as Markdown",
  copied: "Copied Markdown",
  failed: "Copy failed",
};

function NeighbourCard({ item, direction }: { readonly item: DocsNavItem; readonly direction: "Previous" | "Next" }) {
  return (
    <Link
      href={item.path}
      className="flex flex-1 flex-col gap-1 rounded-md border border-rule px-4 py-3 transition-colors hover:bg-paper-2"
    >
      <span className="font-mono text-[11px] uppercase tracking-wide text-ink-3">{direction}</span>
      <span className="text-sm font-semibold text-ink">{item.title}</span>
    </Link>
  );
}

function CopyMarkdownButton({ markdown }: { readonly markdown: string }) {
  const { copyState, copyText } = useCopyFeedback();
  return (
    <button
      type="button"
      onClick={() => {
        void copyText(markdown);
      }}
      className="rounded-md border border-rule px-3 py-1.5 text-xs font-semibold text-ink-2 transition-colors hover:bg-paper-3 hover:text-ink focus-visible:outline-focus"
    >
      <span aria-live="polite">{COPY_MARKDOWN_LABELS[copyState]}</span>
    </button>
  );
}

/** Page actions (copy, raw Markdown, edit on GitHub) and Prev/Next cards under the article. */
export function DocsPageFooter({
  page,
  navigation,
}: {
  readonly page: DocsPageContent;
  readonly navigation: DocsVersionNavigation;
}) {
  const { previous, next } = neighbourPages(navigation, page.slug);
  return (
    <footer className="mt-12 flex flex-col gap-6 border-t border-rule pt-6">
      <div className="flex flex-wrap items-center gap-2 text-xs">
        <CopyMarkdownButton markdown={page.rawMarkdown} />
        <a
          href={page.rawMarkdownPath}
          className="rounded-md border border-rule px-3 py-1.5 font-semibold text-ink-2 transition-colors hover:bg-paper-3 hover:text-ink focus-visible:outline-focus"
        >
          Raw .md
        </a>
        <a
          href={editOnGithubHref(page.sourcePath)}
          target="_blank"
          rel="noopener noreferrer"
          className="ml-auto rounded-md px-3 py-1.5 font-semibold text-ink-3 transition-colors hover:text-ink focus-visible:outline-focus"
        >
          Edit on GitHub
        </a>
      </div>
      <div className="flex flex-col gap-3 sm:flex-row">
        {previous && <NeighbourCard item={previous} direction="Previous" />}
        {next && <NeighbourCard item={next} direction="Next" />}
      </div>
    </footer>
  );
}
