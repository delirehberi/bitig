import { describe, expect, it } from "vitest";
import { buildCurationCandidates } from "./memory-curation";
import { PROJECT_MEMORY_ANCHOR_MAX, PROJECT_MEMORY_TITLE_MAX } from "./project-memory";
import { ROLE_TEMPLATE_SEEDS } from "./role-template-seeds";
import type { HandoffPacket } from "./task-handoff";

const roleId = (slug: string): string => ROLE_TEMPLATE_SEEDS.find((seed) => seed.slug === slug)?.id ?? "";

const PACKET: HandoffPacket = {
  status: "needs_review",
  summary: "Login queries miss the organisation filter\nSee the review comment.",
  artifacts: { branch: null, pr: null, files: ["src/login.ts"] },
  open_questions: [],
  suggested_next_role: "junior-web-developer",
  context_for_next: "Filter by organisation before returning rows.",
  learnings: [],
};

describe("buildCurationCandidates", () => {
  it("fits free-form learnings into the memory limits", () => {
    const [candidate] = buildCurationCandidates(
      {
        ...PACKET,
        learnings: [
          {
            kind: "security",
            title: "t".repeat(PROJECT_MEMORY_TITLE_MAX + 1),
            body: "Scope queries",
            anchors: ["src/a.ts", "src/a.ts", "x".repeat(PROJECT_MEMORY_ANCHOR_MAX + 1)],
          },
        ],
      },
      roleId("junior-web-developer"),
    );
    expect(candidate).toMatchObject({ kind: "gotcha", tags: ["security"], anchors: ["src/a.ts"] });
    expect(candidate?.title).toHaveLength(PROJECT_MEMORY_TITLE_MAX);
  });

  it("turns a review bounce into a gotcha anchored to the reviewed files", () => {
    expect(buildCurationCandidates(PACKET, roleId("code-reviewer"))).toEqual([
      {
        kind: "gotcha",
        title: "Login queries miss the organisation filter",
        body: `${PACKET.summary}\n\n${PACKET.context_for_next}`,
        tags: ["review-bounce"],
        anchors: ["src/login.ts"],
      },
    ]);
  });

  it("adds no gotcha for an approving review or a handoff by another role", () => {
    expect(buildCurationCandidates({ ...PACKET, status: "done" }, roleId("code-reviewer"))).toEqual([]);
    expect(buildCurationCandidates({ ...PACKET, suggested_next_role: null }, roleId("code-reviewer"))).toEqual([]);
    expect(buildCurationCandidates(PACKET, roleId("devops-engineer"))).toEqual([]);
  });
});
