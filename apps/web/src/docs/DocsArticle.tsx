import type { DocsPageContent, DocsVersionNavigation } from "virtual:bitig-docs-manifest";
import { DocsMarkdown } from "./markdown/DocsMarkdown";
import { DocsPageFooter } from "./DocsPageFooter";

/** The centered reading column: title, description, rendered body, and page actions. */
export function DocsArticle({
  page,
  navigation,
}: {
  readonly page: DocsPageContent;
  readonly navigation: DocsVersionNavigation;
}) {
  return (
    <main className="min-w-0 flex-1 px-5 py-10 md:px-10">
      <article className="mx-auto max-w-[72ch]">
        <header className="mb-8 flex flex-col gap-2">
          <h1 className="text-3xl font-bold tracking-tight text-ink">{page.title}</h1>
          <p className="text-base leading-7 text-ink-2">{page.description}</p>
        </header>
        <DocsMarkdown body={page.body} headings={page.headings} />
        <DocsPageFooter page={page} navigation={navigation} />
      </article>
    </main>
  );
}
