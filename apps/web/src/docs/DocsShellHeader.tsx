import type {
  DocsManifest,
  DocsPageContent,
  DocsVersionInfo,
  DocsVersionNavigation,
} from "virtual:bitig-docs-manifest";
import { DocsArchivedBanner } from "./DocsArchivedBanner";
import { DocsFallbackNotice } from "./DocsFallbackNotice";
import { DocsTopBar } from "./DocsTopBar";

interface DocsShellHeaderProps {
  readonly manifest: DocsManifest;
  readonly version: DocsVersionInfo;
  readonly page: DocsPageContent;
  readonly navigation: DocsVersionNavigation;
  readonly sidebarCollapsed: boolean;
  readonly onToggleSidebar: () => void;
  readonly onOpenDrawer: () => void;
  readonly onOpenSearch: () => void;
}

function breadcrumbFor(version: DocsVersionInfo, navigation: DocsVersionNavigation, page: DocsPageContent): string[] {
  const section = navigation.sections.find((candidate) => candidate.id === page.section);
  const parts = ["Docs", version.label];
  if (section) parts.push(section.label);
  if (page.slug) parts.push(page.title);
  return parts;
}

/** Groups the docs header and page notices above the three-column reading layout. */
export function DocsShellHeader({
  manifest,
  version,
  page,
  navigation,
  sidebarCollapsed,
  onToggleSidebar,
  onOpenDrawer,
  onOpenSearch,
}: DocsShellHeaderProps) {
  return (
    <>
      <DocsTopBar
        manifest={manifest}
        versionId={version.id}
        currentSlug={page.slug}
        breadcrumb={breadcrumbFor(version, navigation, page)}
        sidebarCollapsed={sidebarCollapsed}
        onToggleSidebar={onToggleSidebar}
        onOpenDrawer={onOpenDrawer}
        onOpenSearch={onOpenSearch}
      />
      {version.status === "archived" && (
        <DocsArchivedBanner manifest={manifest} version={version} currentSlug={page.slug} />
      )}
      <DocsFallbackNotice pageTitle={page.title} versionLabel={version.label} />
    </>
  );
}
