import {
  buildProjectT3PlanningContext,
  compareCheckpoints,
  compareComments,
  compareTasks,
  isPendingFeedbackTask,
  withTaskCodes,
  type Project,
  type ProjectPlanningKnowledgeEntry,
  type ProjectPlanningRecentNote,
  type StorageProvider,
} from "@bitig/core";

/** Number of recently updated tasks scanned for latest comments and checkpoint decisions (#BIT-271). */
export const PLANNING_RECENT_TASKS_SCAN_LIMIT = 6;
/** Default top-K entries requested from the project knowledge base hook (#BIT-271). */
export const PLANNING_KNOWLEDGE_TOP_K = 5;

export interface ProjectKnowledgeQueryResult {
  readonly entries: readonly ProjectPlanningKnowledgeEntry[];
  readonly totalCount?: number | undefined;
}

/**
 * Hook for the project knowledge base from the agent-team / conversation distillation work
 * (#BIT-271, #BIT-276). Until the backing store is wired, `noopProjectKnowledgeProvider` returns an
 * empty list so planning threads omit the section cleanly while exposing a stable extension point.
 */
export interface ProjectKnowledgeProvider {
  getTopEntries(input: {
    readonly projectId: string;
    readonly query?: string | undefined;
    readonly limit: number;
  }): Promise<ProjectKnowledgeQueryResult>;
}

export const noopProjectKnowledgeProvider: ProjectKnowledgeProvider = {
  getTopEntries: () => Promise.resolve({ entries: [] }),
};

export interface LoadProjectPlanningContextDeps {
  readonly storage: StorageProvider;
  readonly knowledgeProvider?: ProjectKnowledgeProvider | undefined;
  readonly maxChars?: number | undefined;
}

export interface LoadProjectPlanningContextOptions {
  readonly project: Project;
  readonly prompt?: string | undefined;
}

/**
 * Loads a project's tasks, recent decisions/comments, and top knowledge-base entries (when a
 * provider is configured) and formats a bounded planning context block (#BIT-271).
 */
export async function loadProjectPlanningContext(
  deps: LoadProjectPlanningContextDeps,
  options: LoadProjectPlanningContextOptions,
): Promise<string> {
  const { project } = options;
  const knowledgeProvider = deps.knowledgeProvider ?? noopProjectKnowledgeProvider;

  const [allProjects, allTasks, knowledgeResult] = await Promise.all([
    deps.storage.getProjects(),
    deps.storage.getTasks(),
    knowledgeProvider
      .getTopEntries({
        projectId: project.id,
        query: options.prompt,
        limit: PLANNING_KNOWLEDGE_TOP_K,
      })
      .catch((): ProjectKnowledgeQueryResult => ({ entries: [] })),
  ]);

  const projectsWithCurrent = allProjects.some((entry) => entry.id === project.id)
    ? allProjects
    : [...allProjects, project];
  const codedAllTasks = withTaskCodes(allTasks, projectsWithCurrent);

  const recentProjectTasks = codedAllTasks
    .filter(
      (task) =>
        task.projectId === project.id &&
        task.status !== "archived" &&
        !isPendingFeedbackTask(task),
    )
    .sort((left, right) => Date.parse(right.updatedAt) - Date.parse(left.updatedAt) || compareTasks(left, right))
    .slice(0, PLANNING_RECENT_TASKS_SCAN_LIMIT);

  const perTaskNotes = await Promise.all(
    recentProjectTasks.map(async (task): Promise<ProjectPlanningRecentNote[]> => {
      const code = task.code ?? task.id;
      const [comments, checkpoints] = await Promise.all([
        deps.storage.getComments(task.id),
        deps.storage.getCheckpoints(task.id),
      ]);
      const collected: ProjectPlanningRecentNote[] = [];

      const latestCheckpoint = [...checkpoints].sort(compareCheckpoints).at(-1);
      if (latestCheckpoint) {
        for (const decision of latestCheckpoint.stateSnapshot.decisionsMade) {
          const trimmed = decision.trim();
          if (trimmed.length > 0) {
            collected.push({
              kind: "decision",
              taskCode: code,
              taskTitle: task.title,
              text: trimmed,
              timestamp: latestCheckpoint.createdAt,
            });
          }
        }
      }

      const recentComments = [...comments]
        .sort((left, right) => compareComments(right, left))
        .slice(0, 3);
      for (const comment of recentComments) {
        const trimmed = comment.body.trim();
        if (trimmed.length > 0) {
          collected.push({
            kind: "comment",
            taskCode: code,
            taskTitle: task.title,
            author: comment.author ?? comment.authorType,
            text: trimmed,
            timestamp: comment.createdAt,
          });
        }
      }
      return collected;
    }),
  );

  const recentNotes = perTaskNotes
    .flat()
    .sort((left, right) => Date.parse(right.timestamp) - Date.parse(left.timestamp));

  return buildProjectT3PlanningContext({
    project,
    tasks: allTasks,
    allProjects: projectsWithCurrent,
    allTasks,
    recentNotes,
    totalRecentNotesCount: recentNotes.length,
    knowledgeEntries: knowledgeResult.entries,
    ...(knowledgeResult.totalCount !== undefined ? { totalKnowledgeCount: knowledgeResult.totalCount } : {}),
    ...(deps.maxChars !== undefined ? { maxChars: deps.maxChars } : {}),
  });
}
