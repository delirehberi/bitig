import type { DocsHeading } from "virtual:bitig-docs-manifest";
import { useEffect, useState } from "react";

/** A heading counts as active once it crosses the upper part of the viewport. */
const ACTIVE_HEADING_ROOT_MARGIN = "-80px 0px -70% 0px";

/** Tracks which h2/h3 heading is under the reading position; a no-op where IntersectionObserver is absent. */
export function useActiveHeadingId(headings: readonly DocsHeading[]): string | undefined {
  const [activeId, setActiveId] = useState<string | undefined>(undefined);

  useEffect(() => {
    if (headings.length === 0 || typeof IntersectionObserver === "undefined") return;
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting) setActiveId(entry.target.id);
        }
      },
      { rootMargin: ACTIVE_HEADING_ROOT_MARGIN },
    );
    for (const heading of headings) {
      const element = document.getElementById(heading.id);
      if (element) observer.observe(element);
    }
    return () => {
      observer.disconnect();
    };
  }, [headings]);

  return activeId;
}
