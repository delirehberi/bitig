import { useState } from "react";
import { Terminal } from "lucide-react";
import { useLocationHref } from "../../routing/router";
import { RailSectionToggle } from "./RailSectionToggle";
import { T3SectionBody } from "./t3-section/T3SectionBody";
import {
  useTaskT3DerivedModel,
  useTaskT3RunController,
  type TaskT3SectionProps,
} from "./t3-section/task-t3-section-state";
import { createTaskT3Actions } from "./t3-section/useTaskT3Actions";

export function TaskT3Section(props: TaskT3SectionProps) {
  const locationHref = useLocationHref();
  const [sectionOpen, setSectionOpen] = useState(false);
  const state = useTaskT3RunController(props);
  const derived = useTaskT3DerivedModel(props, state);
  const actions = createTaskT3Actions({
    taskId: props.task.id,
    onTaskUpdated: props.onTaskUpdated,
    ...state,
  });

  return (
    <section
      aria-labelledby="task-t3-heading"
      className="mb-5 flex flex-col gap-3 rounded-md border border-rule bg-paper-2 p-3.5"
    >
      <div>
        <h3 id="task-t3-heading" className="m-0">
          <RailSectionToggle
            expanded={sectionOpen}
            controlsId="task-t3-body"
            onToggle={() => {
              setSectionOpen((prev) => !prev);
            }}
          >
            <Terminal size={12} aria-hidden="true" />
            T3 Code Agent
          </RailSectionToggle>
        </h3>
      </div>

      <div id="task-t3-body" hidden={!sectionOpen} className="flex flex-col gap-3">
        <T3SectionBody props={props} state={state} derived={derived} actions={actions} locationHref={locationHref} />
      </div>
    </section>
  );
}
