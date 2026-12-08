import type { DocsHeading } from "virtual:bitig-docs-manifest";
import { useActiveHeadingId } from "./use-active-heading";

/** The sticky "On this page" outline; the heading under the reading position is highlighted. */
export function DocsToc({ headings }: { readonly headings: readonly DocsHeading[] }) {
  const activeId = useActiveHeadingId(headings);
  if (headings.length === 0) return null;
  return (
    <nav aria-label="On this page" className="flex flex-col gap-2 text-xs">
      <p className="font-mono text-[11px] uppercase tracking-wide text-ink-3">On this page</p>
      <ul className="flex flex-col gap-1.5 border-l border-rule">
        {headings.map((heading) => {
          const active = heading.id === activeId;
          return (
            <li key={heading.id}>
              <a
                href={`#${heading.id}`}
                aria-current={active ? "location" : undefined}
                className={`-ml-px block border-l py-0.5 transition-colors ${heading.level === 3 ? "pl-5" : "pl-3"} ${
                  active ? "border-ink font-semibold text-ink" : "border-transparent text-ink-3 hover:text-ink"
                }`}
              >
                {heading.text}
              </a>
            </li>
          );
        })}
      </ul>
    </nav>
  );
}
