import type { Project, StorageMode, Task } from "@bitig/core";
import { render } from "@testing-library/react";
import { vi } from "vitest";
import { FeatureFlagsProvider } from "../../../domain/feature-context";
import { TaskDetailModal } from "../TaskDetailModal";

const TIMESTAMP = "2026-01-01T00:00:00.000Z";

export const PROJECT: Project = {
  id: "01940000-0000-7000-8000-000000000001",
  name: "Bitig App",
  description: "",
  kind: "hobby",
  createdAt: TIMESTAMP,
  updatedAt: TIMESTAMP,
};

export const TASK: Task = {
  id: "01940000-0000-7000-8000-000000000002",
  projectId: PROJECT.id,
  title: "Write documentation",
  description: "Cover the REST API",
  status: "in_progress",
  priority: "high",
  dueDate: "2026-02-01",
  labels: ["docs", "api"],
  isPublic: false,
  createdAt: TIMESTAMP,
  updatedAt: TIMESTAMP,
};

export type ModalHandlerMocks = Record<
  "onClose" | "onEdit" | "onDelete" | "onComplete" | "onArchive" | "onMoveToBacklog",
  ReturnType<typeof vi.fn>
>;

export function renderModal(task: Task | null = TASK, mode: StorageMode = "local"): ModalHandlerMocks {
  const handlers = {
    onClose: vi.fn(),
    onEdit: vi.fn(),
    onDelete: vi.fn(),
    onComplete: vi.fn(),
    onArchive: vi.fn(),
    onMoveToBacklog: vi.fn(),
  };
  render(
    <FeatureFlagsProvider mode={mode}>
      <TaskDetailModal task={task} projects={[PROJECT]} {...handlers} />
    </FeatureFlagsProvider>,
  );
  return handlers;
}
