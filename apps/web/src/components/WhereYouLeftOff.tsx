import { taskCode, whereYouLeftOff, type Project, type Task } from "@bitig/core";
import { useMemo } from "react";
import { Link } from "../routing/Link";
import { taskHref, useLocationHref } from "../routing/router";

interface WhereYouLeftOffProps {
  readonly projects: readonly Project[];
  readonly tasks: readonly Task[];
}

/** The most recently touched tasks as one compact row of links, so a person can pick up where they stopped. */
export function WhereYouLeftOff({ projects, tasks }: WhereYouLeftOffProps) {
  const locationHref = useLocationHref();
  const { recent } = useMemo(() => whereYouLeftOff(projects, tasks), [projects, tasks]);
  if (recent.length === 0) return null;

  return (
    <section
      aria-labelledby="recent-heading"
      className="flex flex-col gap-3 rounded-lg border border-rule bg-paper p-4 shadow-xs"
    >
      <h2 id="recent-heading" className="m-0 font-display text-base font-semibold text-ink">
        Recent
      </h2>
      <ul data-testid="left-off-recent" className="m-0 flex list-none flex-wrap gap-2 p-0">
        {recent.map(({ task, project }) => {
          const code = taskCode(task, project);
          return (
            <li key={task.id}>
              <Link
                href={taskHref(code ?? task.id, locationHref)}
                className="inline-flex min-w-0 items-baseline gap-2 rounded-md border border-rule bg-paper-2 px-3 py-1.5 text-sm text-ink hover:bg-paper-3 hover:text-accent-ink focus-visible:outline-focus"
              >
                {code !== undefined && (
                  <span className="shrink-0 font-mono text-xs font-semibold text-ink-3">{code}</span>
                )}
                <span className="max-w-64 truncate font-semibold">{task.title}</span>
              </Link>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
