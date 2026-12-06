import type { Project } from "@bitig/core";
import type { InsertProjectRecord, ProjectRecord } from "../schema";

export function recordToProject(row: ProjectRecord): Project {
  const project: Project = {
    id: row.id,
    name: row.name,
    description: row.description,
    kind: row.kind,
    createdAt: new Date(row.createdAt).toISOString(),
    updatedAt: new Date(row.updatedAt).toISOString(),
  };
  if (row.resources !== null) {
    project.resources = row.resources.map((resource) => ({ ...resource }));
  }
  if (row.key !== null) {
    project.key = row.key;
  }
  if (row.archived === true) {
    project.archived = true;
  }
  if (row.runNotificationLevel !== null) {
    project.runNotificationLevel = row.runNotificationLevel;
  }
  return project;
}

/** Columns an update may change; identity, organisation and creation time stay as stored. */
export function projectUpdateColumns(project: Project) {
  return {
    name: project.name,
    description: project.description,
    kind: project.kind,
    resources: project.resources ?? null,
    key: project.key ?? null,
    archived: project.archived ?? null,
    runNotificationLevel: project.runNotificationLevel ?? null,
    updatedAt: Date.parse(project.updatedAt),
  };
}

export function projectToRecord(project: Project, orgId: string): InsertProjectRecord {
  return {
    id: project.id,
    orgId,
    ...projectUpdateColumns(project),
    createdAt: Date.parse(project.createdAt),
  };
}
