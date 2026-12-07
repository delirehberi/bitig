import { screen } from "@testing-library/react";
import type { UserEvent } from "@testing-library/user-event";
import type { AgentRun, AgentRunState } from "@bitig/core";

export function makeRun(taskId: string, state: AgentRunState): AgentRun {
  return {
    id: "01940000-0000-7000-8000-000000000001",
    taskId,
    t3ProjectId: "t3-proj",
    threadId: "thread-1",
    state,
    startedAt: "2026-11-01T00:00:00.000Z",
    updatedAt: "2026-11-01T00:00:00.000Z",
  };
}

/** The T3 Code Agent section starts collapsed (#BIT-281); opens it. */
export async function openT3Section(user: UserEvent) {
  await user.click(screen.getByRole("button", { name: "T3 Code Agent" }));
}
