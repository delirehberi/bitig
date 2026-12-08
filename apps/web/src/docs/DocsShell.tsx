import type {
  DocsManifest,
  DocsPageContent,
  DocsVersionInfo,
  DocsVersionNavigation,
} from "virtual:bitig-docs-manifest";
import { useCallback, useState } from "react";
import { DocsArticle } from "./DocsArticle";
import { DocsSearch } from "./DocsSearch";
import { DocsSidebar } from "./DocsSidebar";
import { DocsToc } from "./DocsToc";
import { DocsShellHeader } from "./DocsShellHeader";
import { useDocsSearchShortcut } from "./use-docs-search-shortcut";

const SIDEBAR_DESKTOP_CLASS =
  "md:sticky md:top-14 md:block md:h-[calc(100dvh-3.5rem)] md:w-60 md:shrink-0 md:overflow-y-auto md:border-r md:border-rule md:px-4 md:py-6";
const SIDEBAR_DRAWER_CLASS = "fixed inset-y-0 left-0 z-40 w-72 overflow-y-auto border-r border-rule bg-paper-2 p-5";

interface DocsShellProps {
  readonly manifest: DocsManifest;
  readonly version: DocsVersionInfo;
  readonly navigation: DocsVersionNavigation;
  readonly page: DocsPageContent;
}

function sidebarClass(drawerOpen: boolean, collapsed: boolean): string {
  if (drawerOpen) return SIDEBAR_DRAWER_CLASS;
  if (collapsed) return "hidden";
  return `hidden ${SIDEBAR_DESKTOP_CLASS}`;
}

function DrawerOverlay({ onClose }: { readonly onClose: () => void }) {
  return (
    <button
      type="button"
      aria-label="Close navigation"
      onClick={onClose}
      className="fixed inset-0 z-30 bg-ink/30 md:hidden"
    />
  );
}

/** The 3-column docs layout: collapsible sidebar, centered prose with page actions, sticky outline. */
export function DocsShell({ manifest, version, navigation, page }: DocsShellProps) {
  const [searchOpen, setSearchOpen] = useState(false);
  const [drawerOpen, setDrawerOpen] = useState(false);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const openSearch = useCallback(() => {
    setSearchOpen(true);
  }, []);
  const closeSearch = useCallback(() => {
    setSearchOpen(false);
  }, []);
  const closeDrawer = useCallback(() => {
    setDrawerOpen(false);
  }, []);
  useDocsSearchShortcut(openSearch);

  return (
    <div className="min-h-dvh bg-paper text-ink">
      <DocsShellHeader
        manifest={manifest}
        version={version}
        page={page}
        navigation={navigation}
        sidebarCollapsed={sidebarCollapsed}
        onToggleSidebar={() => {
          setSidebarCollapsed((collapsed) => !collapsed);
        }}
        onOpenDrawer={() => {
          setDrawerOpen(true);
        }}
        onOpenSearch={openSearch}
      />
      <div className="flex">
        <aside aria-label="Documentation sidebar" className={sidebarClass(drawerOpen, sidebarCollapsed)}>
          <DocsSidebar navigation={navigation} currentSlug={page.slug} onNavigate={closeDrawer} />
        </aside>
        {drawerOpen && <DrawerOverlay onClose={closeDrawer} />}
        <DocsArticle page={page} navigation={navigation} />
        <aside className="hidden w-56 shrink-0 py-10 pr-6 xl:sticky xl:top-14 xl:block xl:h-[calc(100dvh-3.5rem)] xl:overflow-y-auto">
          <DocsToc headings={page.headings} />
        </aside>
      </div>
      {searchOpen && <DocsSearch entries={manifest.searchIndexes[version.id] ?? []} onClose={closeSearch} />}
    </div>
  );
}
