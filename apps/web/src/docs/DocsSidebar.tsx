import type { DocsNavItem, DocsVersionNavigation } from "virtual:bitig-docs-manifest";
import { Link } from "../routing/Link";

interface DocsSidebarProps {
  readonly navigation: DocsVersionNavigation;
  readonly currentSlug: string;
  readonly onNavigate: () => void;
}

function SidebarLink({
  item,
  currentSlug,
  onNavigate,
}: {
  readonly item: DocsNavItem;
  readonly currentSlug: string;
  readonly onNavigate: () => void;
}) {
  const active = item.slug === currentSlug;
  return (
    <Link
      href={item.path}
      aria-current={active ? "page" : undefined}
      onClick={onNavigate}
      className={`block rounded-md px-3 py-1.5 text-sm transition-colors ${
        active ? "bg-paper-3 font-semibold text-ink" : "text-ink-2 hover:bg-paper-3 hover:text-ink"
      }`}
    >
      {item.title}
    </Link>
  );
}

/** The version's pages grouped by section, with the current page marked. Pages come from the bundled manifest. */
export function DocsSidebar({ navigation, currentSlug, onNavigate }: DocsSidebarProps) {
  return (
    <nav aria-label="Documentation" className="flex flex-col gap-6">
      <ul className="flex flex-col gap-0.5">
        <li>
          <SidebarLink item={navigation.overview} currentSlug={currentSlug} onNavigate={onNavigate} />
        </li>
      </ul>
      {navigation.sections.map((section) => (
        <section key={section.id} aria-labelledby={`docs-nav-${section.id}`}>
          <p
            id={`docs-nav-${section.id}`}
            className="px-3 pb-1.5 font-mono text-[11px] uppercase tracking-wide text-ink-3"
          >
            {section.label}
          </p>
          <ul className="flex flex-col gap-0.5">
            {section.items.map((item) => (
              <li key={item.slug}>
                <SidebarLink item={item} currentSlug={currentSlug} onNavigate={onNavigate} />
              </li>
            ))}
          </ul>
        </section>
      ))}
    </nav>
  );
}
