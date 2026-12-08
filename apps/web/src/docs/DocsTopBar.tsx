import { Menu, Search, PanelLeftClose, PanelLeftOpen } from "lucide-react";
import type { DocsManifest } from "virtual:bitig-docs-manifest";
import { Link } from "../routing/Link";
import { hrefFor, navigate } from "../routing/router";
import { versionTargetHref, VERSION_FALLBACK_NOTICE_PARAM, VERSION_FALLBACK_NOTICE_VALUE } from "./docs-navigation";

const ICON_SIZE = 16;
const BUTTON_CLASS =
  "inline-flex items-center gap-2 rounded-md px-2.5 py-1.5 text-xs font-semibold text-ink-2 transition-colors hover:bg-paper-3 hover:text-ink focus-visible:outline-focus";

interface DocsTopBarProps {
  readonly manifest: DocsManifest;
  readonly versionId: string;
  readonly currentSlug: string;
  readonly breadcrumb: readonly string[];
  readonly sidebarCollapsed: boolean;
  readonly onToggleSidebar: () => void;
  readonly onOpenDrawer: () => void;
  readonly onOpenSearch: () => void;
}

function VersionSwitcher({
  manifest,
  versionId,
  currentSlug,
}: {
  readonly manifest: DocsManifest;
  readonly versionId: string;
  readonly currentSlug: string;
}) {
  return (
    <select
      aria-label="Documentation version"
      value={versionId}
      onChange={(event) => {
        const { href, keptPage } = versionTargetHref(manifest, event.target.value, currentSlug);
        navigate(keptPage ? href : `${href}?${VERSION_FALLBACK_NOTICE_PARAM}=${VERSION_FALLBACK_NOTICE_VALUE}`);
      }}
      className="rounded-md border border-rule bg-paper px-2 py-1 text-xs font-semibold text-ink focus-visible:outline-focus"
    >
      {manifest.versions.map((version) => (
        <option key={version.id} value={version.id}>
          {version.label}
          {version.status === "latest" ? " (latest)" : ""}
        </option>
      ))}
    </select>
  );
}

function DocsTopBarActions({
  manifest,
  versionId,
  currentSlug,
  onOpenSearch,
}: {
  readonly manifest: DocsManifest;
  readonly versionId: string;
  readonly currentSlug: string;
  readonly onOpenSearch: () => void;
}) {
  return (
    <div className="ml-auto flex items-center gap-2">
      <VersionSwitcher manifest={manifest} versionId={versionId} currentSlug={currentSlug} />
      <button
        type="button"
        onClick={onOpenSearch}
        className={`${BUTTON_CLASS} border border-rule`}
        aria-keyshortcuts="Meta+K Control+K"
      >
        <Search size={ICON_SIZE} aria-hidden="true" />
        <span className="hidden sm:inline">Search</span>
        <kbd className="hidden font-mono text-[11px] text-ink-3 md:inline">⌘K</kbd>
      </button>
      <Link href={hrefFor({ name: "login" })} className={`${BUTTON_CLASS} hidden sm:inline-flex`}>
        Sign in
      </Link>
      <Link
        href={hrefFor({ name: "overview" })}
        className="inline-flex items-center rounded-md bg-ink px-3 py-1.5 text-xs font-semibold text-paper focus-visible:outline-focus"
      >
        Open app
      </Link>
    </div>
  );
}

function Breadcrumb({ parts }: { readonly parts: readonly string[] }) {
  return (
    <nav aria-label="Breadcrumb" className="hidden min-w-0 items-center gap-2 truncate text-xs text-ink-3 sm:flex">
      {parts.map((part, index) => (
        <span key={index} className={index === parts.length - 1 ? "truncate text-ink-2" : "shrink-0"}>
          {index > 0 && <span aria-hidden="true">/ </span>}
          {part}
        </span>
      ))}
    </nav>
  );
}

/** Sticky header: logo, breadcrumb, version switcher, search, and the app CTAs. */
export function DocsTopBar({
  manifest,
  versionId,
  currentSlug,
  breadcrumb,
  sidebarCollapsed,
  onToggleSidebar,
  onOpenDrawer,
  onOpenSearch,
}: DocsTopBarProps) {
  return (
    <header className="sticky top-0 z-30 flex h-14 items-center gap-3 border-b border-rule bg-paper px-4 md:px-6">
      <button
        type="button"
        onClick={onOpenDrawer}
        aria-label="Open documentation navigation"
        className={`${BUTTON_CLASS} md:hidden`}
      >
        <Menu size={ICON_SIZE} aria-hidden="true" />
      </button>
      <button
        type="button"
        onClick={onToggleSidebar}
        aria-label={sidebarCollapsed ? "Show sidebar" : "Hide sidebar"}
        className={`${BUTTON_CLASS} hidden md:inline-flex`}
      >
        {sidebarCollapsed ? (
          <PanelLeftOpen size={ICON_SIZE} aria-hidden="true" />
        ) : (
          <PanelLeftClose size={ICON_SIZE} aria-hidden="true" />
        )}
      </button>
      <Link href="/" aria-label="Bitig home" className="shrink-0">
        <img src="/logo.svg" alt="bitig" width={81} height={32} />
      </Link>
      <Breadcrumb parts={breadcrumb} />
      <DocsTopBarActions
        manifest={manifest}
        versionId={versionId}
        currentSlug={currentSlug}
        onOpenSearch={onOpenSearch}
      />
    </header>
  );
}
