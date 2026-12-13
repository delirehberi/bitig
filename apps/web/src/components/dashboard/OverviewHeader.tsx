import { Link } from "../../routing/Link";
import { hrefFor } from "../../routing/router";

export function OverviewHeader({
  t3Available,
  disconnected,
  hasProjects,
}: {
  readonly t3Available: boolean;
  readonly disconnected: boolean;
  readonly hasProjects: boolean;
}) {
  return (
    <>
      {t3Available && disconnected && (
        <section
          aria-label="T3 connection"
          className="flex flex-wrap items-center justify-between gap-3 rounded-md border border-rule bg-accent-soft px-4 py-2 text-sm text-ink-2"
        >
          <p className="m-0">Connect a T3 host to let agents work on your tasks.</p>
          <Link
            href={hrefFor({ name: "settings" })}
            className="font-semibold text-accent-ink hover:underline focus-visible:outline-focus"
          >
            Connect T3
          </Link>
        </section>
      )}
      <div className="flex flex-wrap items-center justify-between gap-4">
        <h1 className="m-0 font-display text-display font-bold tracking-tight text-ink leading-tight">Overview</h1>
        {t3Available && hasProjects && (
          <Link
            href={hrefFor({ name: "queue", focusPrompt: true })}
            className="rounded-md bg-accent px-4 py-2 text-sm font-semibold text-paper transition-colors hover:bg-accent-ink focus-visible:outline-focus"
          >
            Start work
          </Link>
        )}
      </div>
    </>
  );
}

export function NoProjectsSection() {
  return (
    <section aria-labelledby="projects-heading" className="flex flex-col gap-3 rounded-lg bg-accent-soft px-6 py-6">
      <h2 id="projects-heading" className="m-0 font-display text-xl font-semibold text-ink">
        No projects yet
      </h2>
      <p className="m-0 text-ink-2">
        Ask your agent over MCP to run <code>create_project</code>, or open{" "}
        <Link href={hrefFor({ name: "projects" })} className="font-semibold text-accent-ink hover:underline">
          Projects
        </Link>{" "}
        to create one manually.
      </p>
    </section>
  );
}
