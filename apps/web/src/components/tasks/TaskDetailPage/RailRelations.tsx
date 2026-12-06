import { useState } from "react";
import { Check, Clock } from "lucide-react";
import type { DependencyLinks, HierarchyLinks, TaskLinks } from "@bitig/core";
import { RailSectionToggle } from "../RailSectionToggle";
import { TaskChildrenList } from "../TaskChildrenList";
import { RelatedTaskLink } from "./RelatedTaskLink";
import type { TaskDetailPageProps } from "./types";
import { isClosedStatus } from "./utils";

function ParentSection({ parent }: { readonly parent: NonNullable<HierarchyLinks["parent"]> }) {
  return (
    <div>
      <dt className="mb-1 text-2xs font-semibold uppercase tracking-wider text-ink-3">
        Parent
      </dt>
      <dd className="m-0 flex flex-col gap-1 text-xs">
        <RelatedTaskLink related={parent} closed={isClosedStatus(parent.status)} />
      </dd>
    </div>
  );
}

function DependsOnSection({ dependsOn }: { readonly dependsOn: DependencyLinks["dependsOn"] }) {
  const [open, setOpen] = useState(false);
  return (
    <div>
      <dt className="mb-1">
        <RailSectionToggle
          expanded={open}
          controlsId="task-rail-depends-on"
          onToggle={() => {
            setOpen((prev) => !prev);
          }}
        >
          Depends on
        </RailSectionToggle>
      </dt>
      <dd id="task-rail-depends-on" hidden={!open} className="m-0 flex flex-col gap-1 text-xs">
        {dependsOn.length > 0 ? (
          dependsOn.map((dep) => {
            const closed = isClosedStatus(dep.status);
            const icon = closed ? (
              <Check size={12} aria-hidden="true" className="shrink-0 text-ok" />
            ) : (
              <Clock size={12} aria-hidden="true" className="shrink-0 text-ink-3" />
            );
            return <RelatedTaskLink key={dep.id} related={dep} closed={closed} icon={icon} />;
          })
        ) : (
          <span className="text-ink-3">None</span>
        )}
      </dd>
    </div>
  );
}

function BlocksSection({ dependents }: { readonly dependents: DependencyLinks["dependents"] }) {
  return (
    <div>
      <dt className="mb-1 text-2xs font-semibold uppercase tracking-wider text-ink-3">
        Blocks
      </dt>
      <dd className="m-0 flex flex-col gap-1 text-xs">
        {dependents.map((dep) => (
          <RelatedTaskLink key={dep.id} related={dep} />
        ))}
      </dd>
    </div>
  );
}

/** Rendered even without links, so its open state survives while links load. */
function LinkedTasksSection({ links }: { readonly links: TaskLinks | undefined }) {
  const [open, setOpen] = useState(false);
  if (!links || (links.mentions.length === 0 && links.mentionedIn.length === 0)) return null;
  return (
    <div>
      <dt className="mb-1">
        <RailSectionToggle
          expanded={open}
          controlsId="task-rail-linked-tasks"
          onToggle={() => {
            setOpen((prev) => !prev);
          }}
        >
          Linked tasks
        </RailSectionToggle>
      </dt>
      <dd id="task-rail-linked-tasks" hidden={!open} className="m-0 flex flex-col gap-1 text-xs">
        {[...links.mentions, ...links.mentionedIn].map((linked) => (
          <RelatedTaskLink key={linked.id} related={linked} />
        ))}
      </dd>
    </div>
  );
}

export function RailRelations({ page, now }: { readonly page: TaskDetailPageProps; readonly now: Date }) {
  const { hierarchy, dependencies, links, tasks, agentRuns, activeSessions, onApprove } = page;
  return (
    <>
      {hierarchy?.parent && <ParentSection parent={hierarchy.parent} />}

      {hierarchy && hierarchy.children.length > 0 && (
        <TaskChildrenList
          childrenTasks={hierarchy.children}
          tasks={tasks}
          agentRuns={agentRuns}
          activeSessions={activeSessions}
          now={now}
          onApprove={onApprove}
          variant="rail"
        />
      )}

      <DependsOnSection dependsOn={dependencies?.dependsOn ?? []} />

      {dependencies && dependencies.dependents.length > 0 && (
        <BlocksSection dependents={dependencies.dependents} />
      )}

      <LinkedTasksSection links={links} />
    </>
  );
}
