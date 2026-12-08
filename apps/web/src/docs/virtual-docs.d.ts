// Ambient module declarations for the versioned /docs virtual modules provided by
// bitigDocsPlugin() in apps/web/vite.config.ts (backed by scripts/docs/load-docs.mjs).

declare module "virtual:bitig-docs-manifest" {
  export type DocsSectionId = "getting-started" | "features" | "tutorials" | "reference";
  export type DocsPageSectionId = "overview" | DocsSectionId;
  export type DocsVersionStatus = "latest" | "archived";

  export interface DocsSectionDefinition {
    readonly id: DocsSectionId;
    readonly label: string;
  }

  export interface DocsVersionInfo {
    readonly id: string;
    readonly label: string;
    readonly status: DocsVersionStatus;
    readonly dir: string;
  }

  export interface DocsHeading {
    readonly level: 2 | 3;
    readonly text: string;
    readonly id: string;
  }

  export interface DocsNavItem {
    /** Empty string `""` for the version root `index.md`; `"<section>/<name>"` for section pages. */
    readonly slug: string;
    readonly title: string;
    readonly description: string;
    readonly summary?: string;
    readonly section: DocsPageSectionId;
    readonly order: number;
    /** Canonical route path (`/docs` or `/docs/<slug>` for latest; `/docs/<version>` or `/docs/<version>/<slug>` for archived). */
    readonly path: string;
    /** Raw Markdown asset path (`/docs/index.md` or `/docs/<slug>.md` for latest; `/docs/<version>/...` for archived). */
    readonly rawMarkdownPath: string;
    /** Repository-relative source path (e.g. `docs/site/current/index.md`) for "Edit on GitHub" links. */
    readonly sourcePath: string;
  }

  export interface DocsNavSection {
    readonly id: DocsSectionId;
    readonly label: string;
    readonly items: readonly DocsNavItem[];
  }

  export interface DocsVersionNavigation {
    readonly version: string;
    /** Version root landing page (`index.md`). */
    readonly overview: DocsNavItem;
    /** Ordered documentation sections (`getting-started`, `features`, `tutorials`, `reference`). */
    readonly sections: readonly DocsNavSection[];
    /** Deterministic reading order (`[overview, ...section items]`) for Prev/Next navigation. */
    readonly flatPages: readonly DocsNavItem[];
  }

  export interface DocsSearchEntry {
    readonly slug: string;
    readonly title: string;
    readonly description: string;
    readonly summary?: string;
    readonly section: DocsPageSectionId;
    readonly sectionLabel: string;
    readonly headings: readonly DocsHeading[];
    readonly keywords: readonly string[];
    readonly path: string;
  }

  export interface DocsPageContent extends DocsNavItem {
    readonly version: string;
    readonly keywords: readonly string[];
    readonly headings: readonly DocsHeading[];
    /** Markdown body with YAML frontmatter stripped. */
    readonly body: string;
    /** Full raw Markdown source including YAML frontmatter. */
    readonly rawMarkdown: string;
  }

  export interface DocsManifest {
    readonly latest: string;
    readonly versions: readonly DocsVersionInfo[];
    readonly navigation: Readonly<Record<string, DocsVersionNavigation>>;
    readonly searchIndexes: Readonly<Record<string, readonly DocsSearchEntry[]>>;
  }

  export type DocsPageLoader = () => Promise<DocsPageContent>;
  export type DocsVersionPagesRecord = Readonly<Record<string, DocsPageContent>>;
  export type DocsVersionLoader = () => Promise<DocsVersionPagesRecord>;

  export const DOCS_SECTIONS: readonly DocsSectionDefinition[];
  export const docsManifest: DocsManifest;
  export const docsPageLoaders: Readonly<Record<string, Readonly<Record<string, DocsPageLoader>>>>;
  export const docsVersionLoaders: Readonly<Record<string, DocsVersionLoader>>;

  /** Normalizes `undefined`, `""`, or `"index"` to `""` and trims leading/trailing slashes. */
  export function normalizeDocsSlug(slug?: string): string;
  /** Lazily loads a single page's Markdown chunk for `(versionId, slug)`, or returns `null` if not found. */
  export function loadDocsPage(versionId: string, slug?: string): Promise<DocsPageContent | null>;
  /** Lazily loads all pages of a single major version without downloading other versions. */
  export function loadDocsVersion(versionId: string): Promise<DocsVersionPagesRecord | null>;

  export default docsManifest;
}
