import {
  buildProjectT3PlanningContext,
  compareCheckpoints,
  compareComments,
  compareTasks,
  isPendingFeedbackTask,
  type Project,
  type ProjectPlanningKnowledgeEntry,
  type ProjectPlanningRecentNote,
  type StorageProvider,
  type TaskWithCode,
  toTimestamp,
  withTaskCodes,
} from "@bitig/core";
import type { T3D1Store } from "@bitig/storage-d1";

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

/**
 * Serves the decisions distilled from past conversations as the project's knowledge until a
 * knowledge base exists (#BIT-276). Newest notes come first, which is what the list returns.
 */
export function decisionNoteKnowledgeProvider(store: Pick<T3D1Store, "listDecisionNotes">): ProjectKnowledgeProvider {
  return {
    getTopEntries: async ({ projectId, limit }) => {
      const notes = await store.listDecisionNotes(projectId, limit);
      return {
        entries: notes.map((note) => ({
          id: note.id,
          title: "Decisions from a distilled conversation",
          content: note.body,
          updatedAt: toTimestamp(new Date(note.createdAt)),
        })),
      };
    },
  };
}

export interface LoadProjectPlanningContextDeps {
  readonly storage: StorageProvider;
  readonly knowledgeProvider?: ProjectKnowledgeProvider | undefined;
  readonly maxChars?: number | undefined;
}

export interface LoadProjectPlanningContextOptions {
  readonly project: Project;
  readonly prompt?: string | undefined;
}

/** Newest comments of one task that are quoted as recent notes. */
const RECENT_COMMENTS_PER_TASK = 3;

/** The decisions of the task's latest checkpoint and its newest comments, without blank ones. */
async function loadTaskNotes(storage: StorageProvider, task: TaskWithCode): Promise<ProjectPlanningRecentNote[]> {
  const [comments, checkpoints] = await Promise.all([
    storage.getComments(task.id),
    storage.getCheckpoints(task.id),
  ]);
  const source = { taskCode: task.code ?? task.id, taskTitle: task.title };
  const decisions = checkpoints
    .toSorted(compareCheckpoints)
    .slice(-1)
    .flatMap(({ stateSnapshot, createdAt }) =>
      stateSnapshot.decisionsMade.map(
        (decision): ProjectPlanningRecentNote => ({
          ...source,
          kind: "decision",
          text: decision.trim(),
          timestamp: createdAt,
        }),
      ),
    );
  const recentComments = comments
    .toSorted((left, right) => compareComments(right, left))
    .slice(0, RECENT_COMMENTS_PER_TASK)
    .map(
      (comment): ProjectPlanningRecentNote => ({
        ...source,
        kind: "comment",
        author: comment.author ?? comment.authorType,
        text: comment.body.trim(),
        timestamp: comment.createdAt,
      }),
    );
  return [...decisions, ...recentComments].filter((note) => note.text.length > 0);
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

  const perTaskNotes = await Promise.all(recentProjectTasks.map((task) => loadTaskNotes(deps.storage, task)));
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
