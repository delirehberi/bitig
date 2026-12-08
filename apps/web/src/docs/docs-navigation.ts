import type {
  DocsManifest,
  DocsNavItem,
  DocsSearchEntry,
  DocsVersionInfo,
  DocsVersionNavigation,
} from "virtual:bitig-docs-manifest";
import { hrefFor } from "../routing/router";

const REPOSITORY_BLOB_URL = "https://github.com/delirehberi/bitig/blob/master";
const MAX_SEARCH_RESULTS = 20;
const WHITESPACE_PATTERN = /\s+/;

export function findDocsVersion(manifest: DocsManifest, versionId: string): DocsVersionInfo | undefined {
  return manifest.versions.find((version) => version.id === versionId);
}

/** The canonical in-app path: the latest major version lives at `/docs/...`, older ones at `/docs/<version>/...`. */
export function docsHref(manifest: DocsManifest, versionId: string, slug: string): string {
  return hrefFor({
    name: "docs",
    ...(versionId === manifest.latest ? {} : { version: versionId }),
    ...(slug ? { slug } : {}),
  });
}

/**
 * Where the version switcher (or the archived banner) should send the reader: the same page when the
 * target version has it, otherwise that version's index with `keptPage: false` so the shell can say why.
 */
export function versionTargetHref(
  manifest: DocsManifest,
  targetVersion: string,
  currentSlug: string,
): { readonly href: string; readonly keptPage: boolean } {
  const keptPage = manifest.navigation[targetVersion]?.flatPages.some((page) => page.slug === currentSlug) ?? false;
  return { href: docsHref(manifest, targetVersion, keptPage ? currentSlug : ""), keptPage };
}

export function neighbourPages(
  navigation: DocsVersionNavigation,
  slug: string,
): { readonly previous: DocsNavItem | undefined; readonly next: DocsNavItem | undefined } {
  const index = navigation.flatPages.findIndex((page) => page.slug === slug);
  if (index < 0) return { previous: undefined, next: undefined };
  return { previous: navigation.flatPages[index - 1], next: navigation.flatPages[index + 1] };
}

export function editOnGithubHref(sourcePath: string): string {
  return `${REPOSITORY_BLOB_URL}/${sourcePath}`;
}

/** Every whitespace-separated term must appear somewhere in the entry; an empty query lists the first entries. */
export function filterSearchEntries(entries: readonly DocsSearchEntry[], query: string): readonly DocsSearchEntry[] {
  const terms = query
    .trim()
    .toLowerCase()
    .split(WHITESPACE_PATTERN)
    .filter((term) => term.length > 0);
  if (terms.length === 0) return entries.slice(0, MAX_SEARCH_RESULTS);
  return entries
    .filter((entry) => {
      const haystack = [
        entry.title,
        entry.description,
        entry.sectionLabel,
        entry.keywords.join(" "),
        entry.headings.map((heading) => heading.text).join(" "),
      ]
        .join(" ")
        .toLowerCase();
      return terms.every((term) => haystack.includes(term));
    })
    .slice(0, MAX_SEARCH_RESULTS);
}

/** Query parameter set when a version switch could not keep the reader's page and fell back to the index. */
export const VERSION_FALLBACK_NOTICE_PARAM = "notice";
export const VERSION_FALLBACK_NOTICE_VALUE = "page-missing";
