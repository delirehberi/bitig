import type { CreateTaskInput, Project, Task } from "@bitig/core";
import type { TaskModalFormValues } from "./types";

function resolveDefaultProjectId(
  defaultProjectId: string | undefined,
  projects: readonly Project[],
): string {
  if (defaultProjectId !== undefined) return defaultProjectId;
  const firstProject = projects[0];
  return firstProject ? firstProject.id : "";
}

function optionalStringsFromTask(task: Task) {
  return {
    priority: task.priority ?? ("" as const),
    dueDate: task.dueDate ?? "",
    labelsInput: task.labels ? task.labels.join(", ") : "",
    needsHuman: task.needsHuman ?? "",
    parentId: task.parentId ?? "",
  };
}

function collectionsFromTask(task: Task) {
  return {
    checklist: task.checklist ? task.checklist.map((item) => ({ ...item })) : [],
    dependsOn: task.dependsOn ? [...task.dependsOn] : [],
  };
}

export function getInitialFormValues(
  task: Task | null | undefined,
  defaultProjectId: string | undefined,
  projects: readonly Project[],
): TaskModalFormValues {
  if (!task) {
    return {
      projectId: resolveDefaultProjectId(defaultProjectId, projects),
      title: "",
      description: "",
      status: "todo",
      priority: "",
      dueDate: "",
      labelsInput: "",
      needsHuman: "",
      checklist: [],
      parentId: "",
      dependsOn: [],
    };
  }
  return {
    projectId: task.projectId,
    title: task.title,
    description: task.description,
    status: task.status,
    ...optionalStringsFromTask(task),
    ...collectionsFromTask(task),
  };
}

export function shouldResetParentForProject(
  parentId: string,
  nextProjectId: string,
  tasks: readonly Task[] | undefined,
): boolean {
  if (!parentId || !tasks) return false;
  const chosenParent = tasks.find((t) => t.id === parentId);
  return Boolean(chosenParent && chosenParent.projectId !== nextProjectId);
}

function buildOptionalTextAndMetaFields(values: TaskModalFormValues) {
  const labels = values.labelsInput
    .split(",")
    .map((l) => l.trim())
    .filter(Boolean);
  const trimmedNeedsHuman = values.needsHuman.trim();
  return {
    ...(values.priority ? { priority: values.priority } : {}),
    ...(values.dueDate ? { dueDate: values.dueDate } : {}),
    ...(labels.length > 0 ? { labels } : {}),
    ...(trimmedNeedsHuman ? { needsHuman: trimmedNeedsHuman } : {}),
  };
}

function buildChecklistAndRelationFields(values: TaskModalFormValues, isEditing: boolean) {
  // Items whose text was cleared while editing are dropped rather than rejected.
  const items = values.checklist
    .map((item) => ({ ...item, text: item.text.trim() }))
    .filter((item) => item.text !== "");
  return {
    // When editing, an empty list is sent so removing every item clears the checklist.
    ...(items.length > 0 || isEditing ? { checklist: items } : {}),
    ...(values.parentId ? { parentId: values.parentId } : {}),
    ...(values.dependsOn.length > 0 ? { dependsOn: values.dependsOn } : {}),
  };
}

export function buildCreateTaskPayload(
  values: TaskModalFormValues,
  isPublic: boolean,
  isEditing: boolean,
): CreateTaskInput {
  return {
    projectId: values.projectId,
    title: values.title.trim(),
    description: values.description.trim(),
    status: values.status,
    isPublic,
    ...buildOptionalTextAndMetaFields(values),
    ...buildChecklistAndRelationFields(values, isEditing),
  };
}

export function validateTaskForm(values: TaskModalFormValues): string | null {
  if (!values.title.trim()) return "Task title is required";
  if (!values.projectId) return "Please select a project";
  return null;
}
