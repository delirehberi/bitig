import type { ReactNode } from "react";
import { Link } from "../../../routing/Link";
import { taskHref, useLocationHref } from "../../../routing/router";

const LINK_CLASS = "inline-flex items-center gap-1.5 text-ink hover:text-accent-ink focus-visible:outline-focus";

export function RelatedTaskLink({
  related,
  closed,
  icon,
}: {
  readonly related: { readonly id: string; readonly code?: string | undefined; readonly title: string };
  /** Strikes the link through when true; omit for lists that never strike. */
  readonly closed?: boolean | undefined;
  readonly icon?: ReactNode;
}) {
  const locationHref = useLocationHref();
  return (
    <Link
      href={taskHref(related.code ?? related.id, locationHref)}
      className={
        closed === undefined ? LINK_CLASS : `${LINK_CLASS} ${closed ? "line-through text-ink-3" : ""}`
      }
    >
      {icon}
      <span className="font-mono font-semibold">{related.code ?? related.id}</span>
      <span className="min-w-0 truncate">{related.title}</span>
    </Link>
  );
}
