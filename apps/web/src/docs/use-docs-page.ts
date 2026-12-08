import { loadDocsPage, type DocsPageContent } from "virtual:bitig-docs-manifest";
import { useEffect, useState } from "react";

export type DocsPageResult =
  | { readonly kind: "loading" }
  | { readonly kind: "ready"; readonly page: DocsPageContent }
  | { readonly kind: "missing" }
  | { readonly kind: "error" };

interface LoadedPage {
  readonly key: string;
  readonly page: DocsPageContent | null;
  readonly failed: boolean;
}

/** Loads one page chunk for `(versionId, slug)`; stale responses are dropped when the route changes. */
export function useDocsPage(versionId: string, slug: string): DocsPageResult {
  const key = `${versionId}\u0000${slug}`;
  const [loaded, setLoaded] = useState<LoadedPage | null>(null);

  useEffect(() => {
    let cancelled = false;
    loadDocsPage(versionId, slug).then(
      (page) => {
        if (!cancelled) setLoaded({ key, page, failed: false });
      },
      () => {
        if (!cancelled) setLoaded({ key, page: null, failed: true });
      },
    );
    return () => {
      cancelled = true;
    };
  }, [key, versionId, slug]);

  if (loaded?.key !== key) return { kind: "loading" };
  if (loaded.failed) return { kind: "error" };
  if (loaded.page === null) return { kind: "missing" };
  return { kind: "ready", page: loaded.page };
}
