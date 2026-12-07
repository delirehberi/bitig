import type { Project, Task } from "@bitig/core";
import { render } from "@testing-library/react";
import { vi, type Mock } from "vitest";
import { FeatureFlagsProvider } from "../../../domain/feature-context";
import { TaskBoard, type TaskMove } from "../TaskBoard";

export const TIMESTAMP = "2026-01-01T00:00:00.000Z";

export const PROJECT: Project = {
  id: "01940000-0000-7000-8000-000000000001",
  name: "Bitig App",
  description: "",
  kind: "hobby",
  createdAt: TIMESTAMP,
  updatedAt: TIMESTAMP,
};

export function task(n: number, order: number, status: Task["status"] = "todo"): Task {
  return {
    id: `01940000-0000-7000-8000-00000000001${String(n)}`,
    projectId: PROJECT.id,
    title: `Task ${String(n)}`,
    description: "",
    status,
    isPublic: false,
    createdAt: TIMESTAMP,
    updatedAt: TIMESTAMP,
    order,
  };
}

export const FIRST = task(1, 0);
export const SECOND = task(2, 1);
export const THIRD = task(3, 2);
export const STARTED = task(4, 0, "in_progress");

export function renderBoard(
  onMove: (moves: readonly TaskMove[]) => void,
  tasks: Task[] = [FIRST, SECOND, THIRD, STARTED],
) {
  render(
    <FeatureFlagsProvider mode="cloudflare">
      <TaskBoard
        tasks={tasks}
        projects={[PROJECT]}
        onView={vi.fn()}
        onEdit={vi.fn()}
        onDelete={vi.fn()}
        onComplete={vi.fn()}
        onStatusChange={vi.fn()}
        onMove={onMove}
      />
    </FeatureFlagsProvider>,
  );
}

export function summary(onMove: ReturnType<typeof vi.fn>) {
  const [moves] = onMove.mock.lastCall as [readonly TaskMove[]];
  return moves.map((m) => [m.task.title, m.patch]);
}

export const dataTransfer: {
  setData: Mock<(format: string, data: string) => void>;
  dropEffect: string;
  effectAllowed: string;
} = {
  setData: vi.fn<(format: string, data: string) => void>(),
  dropEffect: "",
  effectAllowed: "",
};
