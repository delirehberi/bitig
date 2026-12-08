import { Link } from "../routing/Link";
import { hrefFor } from "../routing/router";

/** The Docs 404 page for unknown `/docs/*` slugs and versions. */
export function DocsNotFound() {
  return (
    <main className="mx-auto flex min-h-dvh max-w-xl flex-col items-start justify-center gap-4 px-6">
      <p className="font-mono text-xs uppercase tracking-wide text-ink-3">404</p>
      <h1 className="text-3xl font-bold tracking-tight text-ink">Documentation page not found</h1>
      <p className="text-sm leading-6 text-ink-2">
        This page does not exist in the docs for this version. Check the address, or start again from the docs index.
      </p>
      <div className="flex flex-wrap gap-3 text-sm font-semibold">
        <Link
          href={hrefFor({ name: "docs" })}
          className="rounded-md bg-ink px-3 py-1.5 text-paper focus-visible:outline-focus"
        >
          Back to the docs
        </Link>
        <Link
          href={hrefFor({ name: "landing" })}
          className="rounded-md border border-rule px-3 py-1.5 text-ink-2 focus-visible:outline-focus"
        >
          Bitig home
        </Link>
      </div>
    </main>
  );
}
