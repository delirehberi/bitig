import { z } from "zod";
import {
  PROJECT_KINDS,
  PROJECT_PROPOSAL_TASKS_MAX,
  ProjectKeySchema,
  ProjectProposalSchema,
  type ProjectProposal,
  type T3ThreadMessage,
} from "@bitig/core";
import { findFencedReply } from "./distill";

const ProjectDraftReplySchema = ProjectProposalSchema.extend({
  requestedAt: z.string().trim().min(1),
  /** A key the agent got wrong is dropped so the person can type one, instead of losing the draft. */
  key: z.unknown().transform((value) => ProjectKeySchema.safeParse(value).data),
});

/** The follow-up sent to a conversation without a project when a person asks for a project draft (#BIT-277). */
export function buildProjectDraftFollowUp(requestedAt: string): string {
  const kinds = PROJECT_KINDS.join(" | ");
  return [
    "Draft a Bitig project from this conversation. Do not edit files and do not call any Bitig tool: the person reviews the draft and creates the project.",
    "",
    "Reply with exactly one fenced ```json block and nothing after it, shaped as " +
      `{"requestedAt": "${requestedAt}", "name": "...", "key": "...", "kind": "...", "description": "...", ` +
      '"tasks": [{"title": "...", "description": "...", "priority": "medium"}]}.',
    "- name: a short project name.",
    "- key: 2-10 uppercase letters or digits, starting with a letter.",
    `- kind: one of ${kinds}.`,
    "- description: what the project is and why, in a few sentences.",
    `- tasks: the first concrete tasks, at most ${String(PROJECT_PROPOSAL_TASKS_MAX)}. priority is optional: trivial | low | medium | high | urgent.`,
  ].join("\n");
}

/** Finds the project draft replying to a pending request among the thread's messages. */
export function extractProjectDraft(
  messages: readonly T3ThreadMessage[],
  requestedAt: string,
): ProjectProposal | undefined {
  const reply = findFencedReply(messages, requestedAt, ProjectDraftReplySchema);
  if (!reply) return undefined;
  const { name, key, kind, description, tasks } = reply;
  return { name, kind, description, tasks, ...(key !== undefined ? { key } : {}) };
}
