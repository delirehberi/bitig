/*
 * Pure path helpers for the public docs routes (`/docs`, `/docs/v<major>`, `/docs/.../<slug>`).
 * Kept apart from route-codec so that module stays within its size budget; it is the one place
 * docs paths are parsed and built.
 */

export interface DocsPathRoute {
  readonly name: "docs";
  readonly version?: string;
  readonly slug?: string;
}

const DOCS_PATH = "/docs";
const DOCS_VERSION_SEGMENT_PATTERN = /^v(?:0|[1-9]\d*)$/;

export function parseDocsPath(trimmed: string, decodeSegment: (segment: string) => string): DocsPathRoute | null {
  if (trimmed === DOCS_PATH) return { name: "docs" };
  if (!trimmed.startsWith(`${DOCS_PATH}/`)) return null;
  const rawRest = trimmed.slice(DOCS_PATH.length + 1);
  const decoded = rawRest.split("/").map(decodeSegment);
  if (decoded.some((seg) => seg.length === 0)) {
    return { name: "docs", slug: rawRest };
  }
  const [first, ...rest] = decoded;
  if (first !== undefined && DOCS_VERSION_SEGMENT_PATTERN.test(first)) {
    const slug = rest.join("/");
    return { name: "docs", version: first, ...(slug ? { slug } : {}) };
  }
  const slug = decoded.join("/");
  return { name: "docs", ...(slug ? { slug } : {}) };
}

function encodeSlugPath(slug: string): string {
  return slug
    .split("/")
    .filter((part) => part.length > 0)
    .map((part) => encodeURIComponent(part))
    .join("/");
}

export function hrefForDocs(route: DocsPathRoute): string {
  const versionSegment = route.version ? `/${encodeURIComponent(route.version)}` : "";
  const encodedSlug = route.slug ? encodeSlugPath(route.slug) : "";
  const slugSegment = encodedSlug ? `/${encodedSlug}` : "";
  return `${DOCS_PATH}${versionSegment}${slugSegment}`;
}
