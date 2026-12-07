/**
 * Composes the prompt a role-assigned task starts its T3 thread with (#BIT-231).
 *
 * Order: organisation base prompt, role prompt, project brief, task launch prompt, handoff packet.
 * Blank optional sections are dropped so the prompt never carries an empty heading. Environment-neutral.
 */

export interface RunPromptRole {
  readonly name: string;
  readonly systemPrompt: string;
}

export interface ComposeRunPromptInput {
  readonly orgBasePrompt?: string | undefined;
  readonly role: RunPromptRole;
  readonly projectBrief?: string | undefined;
  readonly taskPrompt: string;
  readonly handoffPacket?: string | undefined;
}

function nonBlank(section: string | undefined): string | undefined {
  const trimmed = section?.trim();
  return trimmed && trimmed.length > 0 ? trimmed : undefined;
}

/** Every role gets this rule: memory is advisory, so code wins and corrections are reported (#BIT-240). */
export const PROJECT_MEMORY_TRUST_SECTION =
  "## Project memory\n\nProject memory is a strong hint, not truth. If code contradicts it, trust the code and report the correction in `learnings`.";

export function composeRunPrompt(input: ComposeRunPromptInput): string {
  const roleSection = `## Role: ${input.role.name}\n\n${input.role.systemPrompt.trim()}`;
  const sections = [
    nonBlank(input.orgBasePrompt),
    roleSection,
    PROJECT_MEMORY_TRUST_SECTION,
    nonBlank(input.projectBrief),
    nonBlank(input.taskPrompt),
    nonBlank(input.handoffPacket),
  ];
  return sections.filter((section): section is string => section !== undefined).join("\n\n");
}
