import { docsManifest, normalizeDocsSlug } from "virtual:bitig-docs-manifest";
import { useEffect } from "react";
import type { DocsRoute } from "../routing/route-codec";
import { navigate } from "../routing/router";
import { DocsNotFound } from "./DocsNotFound";
import { DocsShell } from "./DocsShell";
import { docsHref, findDocsVersion } from "./docs-navigation";
import { useDocsPage } from "./use-docs-page";

function LoadingDocs() {
  return (
    <p role="status" className="grid min-h-dvh place-items-center text-sm text-ink-3">
      Loading documentation…
    </p>
  );
}

/** `/docs/<latest>/...` is the same page as `/docs/...`; the replace keeps history clean and the hash intact. */
function useCanonicalDocsUrl(route: DocsRoute, slug: string): void {
  const isExplicitLatest = route.version !== undefined && route.version === docsManifest.latest;
  useEffect(() => {
    if (!isExplicitLatest) return;
    const { search, hash } = window.location;
    navigate(`${docsHref(docsManifest, docsManifest.latest, slug)}${search}${hash}`, { replace: true });
  }, [isExplicitLatest, slug]);
}

/**
 * The public documentation site at `/docs`. It loads its own chunk and reads only the bundled docs
 * manifest and page chunks, so it makes no Worker API calls.
 */
export function DocsApp({ route }: { readonly route: DocsRoute }) {
  const versionId = route.version ?? docsManifest.latest;
  const slug = normalizeDocsSlug(route.slug);
  useCanonicalDocsUrl(route, slug);
  const version = findDocsVersion(docsManifest, versionId);
  const pageResult = useDocsPage(versionId, slug);

  if (version === undefined) return <DocsNotFound />;
  if (pageResult.kind === "loading") return <LoadingDocs />;
  if (pageResult.kind === "missing") return <DocsNotFound />;
  if (pageResult.kind === "error") {
    return (
      <p role="alert" className="grid min-h-dvh place-items-center text-sm text-ink-3">
        This documentation page failed to load. Refresh the page to try again.
      </p>
    );
  }
  const navigation = docsManifest.navigation[versionId];
  if (navigation === undefined) return <DocsNotFound />;
  return <DocsShell manifest={docsManifest} version={version} navigation={navigation} page={pageResult.page} />;
}
