import { ProjectDetailActions } from "./ProjectDetailPage/Actions";
import { ProjectDetailHeader, ProjectDetailTabs, ProjectDetailTopBar } from "./ProjectDetailPage/Header";
import { ProjectDetailTabContent } from "./ProjectDetailPage/TabContent";
import { projectDetailTabs, resolveActiveTab } from "./ProjectDetailPage/tabs";
import type { ProjectDetailPageProps } from "./ProjectDetailPage/types";

export type { ProjectDetailPageProps } from "./ProjectDetailPage/types";

/**
 * Dedicated full-page project detail view (#BIT-401) with Overview / Memory / Feedback tabs
 * driven by `/projects/:ref?tab=`. Replaces the overloaded ProjectDetailModal.
 */
export function ProjectDetailPage(props: ProjectDetailPageProps) {
  const { project, tab } = props;
  const tabs = projectDetailTabs(Boolean(props.memoryEnabled), Boolean(props.feedbackFormsEnabled));
  const activeTab = resolveActiveTab(tab, tabs);

  return (
    <div data-testid="project-detail-page" className="mx-auto w-full max-w-3xl">
      <ProjectDetailTopBar project={project} />
      <ProjectDetailHeader project={project} />
      {tabs.length > 1 && <ProjectDetailTabs project={project} tabs={tabs} activeTab={activeTab} />}
      <ProjectDetailTabContent props={props} project={project} activeTab={activeTab} />
      <ProjectDetailActions
        project={project}
        onEdit={props.onEdit}
        onDelete={props.onDelete}
        onSelectTasks={props.onSelectTasks}
        onArchive={props.onArchive}
        onRecover={props.onRecover}
      />
    </div>
  );
}
