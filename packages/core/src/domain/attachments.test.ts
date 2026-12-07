import { describe, expect, it, vi } from "vitest";
import { InMemoryStorage } from "../memory/memory-storage";
import { createTestRuntime } from "../testing/fixtures";
import { formatT3CommentAttachmentContext } from "../index";
import {
  PROMPT_ATTACHMENT_INLINE_MAX_BYTES,
  encodeUtf8,
  formatAttachmentReferenceLine,
  formatCommentAttachmentContext,
  formatLaunchPromptAttachmentSections,
  formatPromptAttachmentsSection,
  loadLaunchPromptAttachments,
  type PromptAttachment,
} from "./attachments";

describe("runtime-agnostic launch prompt attachments (BIT-304)", () => {
  async function createTasks() {
    const runtime = createTestRuntime();
    const storage = new InMemoryStorage(runtime);
    const project = await storage.createProject({ name: "Bitig", key: "BIT" });
    const umbrella = await storage.saveTask({
      projectId: project.id,
      title: "Umbrella plan",
    });
    const child = await storage.saveTask({
      projectId: project.id,
      parentId: umbrella.id,
      title: "Child implementation",
    });
    return { storage, project, umbrella, child };
  }

  it("returns empty arrays and avoids blob reads when neither task nor umbrella has attachments", async () => {
    const { storage, umbrella, child } = await createTasks();
    const getAttachmentSpy = vi.spyOn(storage, "getAttachment");

    const loaded = await loadLaunchPromptAttachments(storage, {
      taskId: child.id,
      umbrellaTaskId: umbrella.id,
    });

    expect(loaded).toEqual({ taskAttachments: [], umbrellaAttachments: [] });
    expect(getAttachmentSpy).not.toHaveBeenCalled();

    const formatted = formatLaunchPromptAttachmentSections({
      taskAttachments: loaded.taskAttachments,
      umbrellaAttachments: loaded.umbrellaAttachments,
      umbrellaTaskCode: "BIT-1",
    });
    expect(formatted).toEqual({});
  });

  it("loads task-only attachments, inlines small text files, and skips blob reads for binaries and oversized text", async () => {
    const { storage, child } = await createTasks();
    const spec = await storage.addAttachment({
      taskId: child.id,
      name: "spec.md",
      mimeType: "text/markdown",
      data: "# Spec\n\n```ts\nexport const answer = 42;\n```\n",
    });
    const image = await storage.addAttachment({
      taskId: child.id,
      name: "mockup.png",
      mimeType: "image/png",
      data: new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a]),
    });
    const bigLog = await storage.addAttachment({
      taskId: child.id,
      name: "trace.log",
      mimeType: "text/plain",
      data: "x".repeat(PROMPT_ATTACHMENT_INLINE_MAX_BYTES + 10),
    });

    const getAttachmentSpy = vi.spyOn(storage, "getAttachment");
    const loaded = await loadLaunchPromptAttachments(storage, { taskId: child.id });

    expect(loaded.umbrellaAttachments).toEqual([]);
    expect(loaded.taskAttachments).toHaveLength(3);
    expect(loaded.taskAttachments[0]?.textContent).toContain("export const answer = 42;");
    expect(loaded.taskAttachments[1]?.textContent).toBeUndefined();
    expect(loaded.taskAttachments[2]?.textContent).toBeUndefined();
    // Only the eligible small text file should have its bytes fetched.
    expect(getAttachmentSpy).toHaveBeenCalledTimes(1);
    expect(getAttachmentSpy).toHaveBeenCalledWith(spec.id, undefined);

    const formatted = formatLaunchPromptAttachmentSections({
      taskAttachments: loaded.taskAttachments,
      umbrellaAttachments: loaded.umbrellaAttachments,
    });
    expect(formatted.umbrellaSection).toBeUndefined();
    expect(formatted.taskSection).toBeDefined();
    const section = formatted.taskSection ?? "";
    expect(section).toContain("## Attachments");
    // Nested triple-backtick code block inside spec.md should be safely wrapped in a 4-backtick fence.
    expect(section).toContain("````markdown\n# Spec\n\n```ts\nexport const answer = 42;\n```\n````");
    expect(section).toContain(`### \`spec.md\` (\`text/markdown\`, ${String(spec.size)} bytes, id: \`${spec.id}\`)`);
    expect(section).toContain("Other attachments (call `get_attachment` to inspect):");
    expect(section).toContain(formatAttachmentReferenceLine(image));
    expect(section).toContain(
      `\`trace.log\` (id: \`${bigLog.id}\`, text/plain, ${String(bigLog.size)} bytes, too large to inline (${String(PROMPT_ATTACHMENT_INLINE_MAX_BYTES)}-byte limit)) — inspect with \`get_attachment({ id: "${bigLog.id}" })\``,
    );
  });

  it("loads both task and umbrella attachments and enforces a shared total inline byte budget", async () => {
    const { storage, umbrella, child } = await createTasks();
    const taskNote = await storage.addAttachment({
      taskId: child.id,
      name: "task-notes.txt",
      mimeType: "text/plain",
      data: "A".repeat(40),
    });
    const umbrellaPlan = await storage.addAttachment({
      taskId: umbrella.id,
      name: "plan.md",
      mimeType: "text/markdown",
      data: "# Plan\n" + "B".repeat(30),
    });
    const umbrellaExtra = await storage.addAttachment({
      taskId: umbrella.id,
      name: "extra.yaml",
      mimeType: "application/yaml",
      data: "key: " + "C".repeat(40),
    });
    const umbrellaDiagram = await storage.addAttachment({
      taskId: umbrella.id,
      name: "architecture.pdf",
      mimeType: "application/pdf",
      data: new Uint8Array([0x25, 0x50, 0x44, 0x46]),
    });

    const loaded = await loadLaunchPromptAttachments(
      storage,
      { taskId: child.id, umbrellaTaskId: umbrella.id },
      { maxInlineBytes: 60, maxTotalInlineBytes: 90 },
    );

    expect(loaded.taskAttachments[0]?.textContent).toBe("A".repeat(40));
    expect(loaded.umbrellaAttachments[0]?.textContent).toBe("# Plan\n" + "B".repeat(30));
    // Remaining budget is 90 - 40 - 37 = 13 bytes, so extra.yaml (45 bytes) is not hydrated.
    expect(loaded.umbrellaAttachments[1]?.textContent).toBeUndefined();
    expect(loaded.umbrellaAttachments[2]?.textContent).toBeUndefined();

    const formatted = formatLaunchPromptAttachmentSections(
      {
        taskAttachments: loaded.taskAttachments,
        umbrellaAttachments: loaded.umbrellaAttachments,
        umbrellaTaskCode: "BIT-1",
      },
      { maxInlineBytes: 60, maxTotalInlineBytes: 90 },
    );
    expect(formatted.taskSection).toContain(`### \`task-notes.txt\``);
    expect(formatted.taskSection).toContain("A".repeat(40));
    expect(formatted.taskSection).not.toContain("Other attachments");
    expect(formatted.taskSection).toContain(taskNote.id);

    const umbrellaSection = formatted.umbrellaSection ?? "";
    expect(umbrellaSection).toContain("## Umbrella Task Attachments (BIT-1)");
    expect(umbrellaSection).toContain(
      `### \`plan.md\` (\`text/markdown\`, ${String(umbrellaPlan.size)} bytes, id: \`${umbrellaPlan.id}\`)`,
    );
    expect(umbrellaSection).toContain("# Plan");
    expect(umbrellaSection).toContain(
      `\`extra.yaml\` (id: \`${umbrellaExtra.id}\`, application/yaml, ${String(umbrellaExtra.size)} bytes, omitted inline to stay within prompt attachment budget) — inspect with \`get_attachment({ id: "${umbrellaExtra.id}" })\``,
    );
    expect(umbrellaSection).toContain(formatAttachmentReferenceLine(umbrellaDiagram));
  });

  it("ignores NUL-containing text files, supports raw Uint8Array data, and keeps comment context formatting aligned", async () => {
    const { storage, child } = await createTasks();
    const nulAtt = await storage.addAttachment({
      taskId: child.id,
      name: "binary-as-text.txt",
      mimeType: "text/plain",
      data: new Uint8Array([0x68, 0x69, 0x00, 0x21]),
    });

    const loaded = await loadLaunchPromptAttachments(storage, {
      taskId: child.id,
      umbrellaTaskId: child.id, // Same ID must not duplicate into umbrellaAttachments
    });
    expect(loaded.umbrellaAttachments).toEqual([]);
    expect(loaded.taskAttachments[0]?.textContent).toBeUndefined();

    const section = formatPromptAttachmentsSection("## Attachments", loaded.taskAttachments);
    expect(section).toContain(formatAttachmentReferenceLine(nulAtt));
    expect(section).not.toContain("```text");

    const rawBytes = encodeUtf8('{"ok":true}');
    const rawAttachment: PromptAttachment = {
      id: "att-json-1",
      name: "config.json",
      mimeType: "application/json",
      size: rawBytes.byteLength,
      data: rawBytes,
    };
    const rawSection = formatPromptAttachmentsSection("## Attachments", [rawAttachment]);
    expect(rawSection).toContain('```json\n{"ok":true}\n```');

    expect(formatT3CommentAttachmentContext).toBe(formatCommentAttachmentContext);
    const commentCtx = formatCommentAttachmentContext("", [
      { id: "att-1", name: "a.png", mimeType: "image/png", size: 512 },
    ]);
    expect(commentCtx).toContain(
      formatAttachmentReferenceLine({ id: "att-1", name: "a.png", mimeType: "image/png", size: 512 }),
    );
  });
});
