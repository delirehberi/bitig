import type { Project } from "@bitig/core";
import { useRunProfiles } from "../../../domain/run-profiles";
import { ProjectDetailBody } from "../ProjectDetailBody";
import { ProjectFeedbackPanel } from "../ProjectFeedbackPanel";
import { ProjectMemoryPanel } from "../ProjectMemoryPanel";
import type { ProjectDetailPageProps, ProjectDetailTab } from "./types";

export function ProjectDetailTabContent({
  props,
  project,
  activeTab,
}: {
  readonly props: ProjectDetailPageProps;
  readonly project: Project;
  readonly activeTab: ProjectDetailTab;
}) {
  const { levels: runLevels } = useRunProfiles();

  if (activeTab === "memory") {
    return (
      <ProjectMemoryPanel
        key={`memory-${project.id}`}
        projectId={project.id}
        projectKey={project.key}
        tasks={props.tasks.filter((task) => task.projectId === project.id)}
        canEdit={Boolean(props.canEditMemory)}
      />
    );
  }
  if (activeTab === "feedback") {
    return (
      <ProjectFeedbackPanel
        key={`feedback-${project.id}`}
        projectId={project.id}
        canEdit={Boolean(props.canEditFeedbackForms)}
      />
    );
  }
  return (
    <ProjectDetailBody
      project={project}
      tasks={props.tasks}
      activeSessions={props.activeSessions ?? []}
      runLevels={runLevels}
      canManageHostFolder={Boolean(props.canManageHostFolder)}
      onMappingChange={props.onMappingChange}
      onNotificationLevelChange={props.onNotificationLevelChange}
    />
  );
}
