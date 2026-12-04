import { z } from "zod";

const MAX_IDENTITY_LENGTH = 16_000;
const ItemSchema = z.object({
  itemId: z.string(), type: z.string(), updatedAt: z.iso.datetime(),
  createdAt: z.iso.datetime().optional(), runId: z.string().optional(),
  status: z.string().optional(), text: z.string().optional(), title: z.string().nullable().optional(),
  textTruncated: z.boolean().optional(),
});
export type StreamItem = z.output<typeof ItemSchema>;
export interface StuckEvent {
  readonly id: string;
  readonly at: string;
  readonly kind: "command" | "edit";
  readonly identity: string;
  readonly failed: boolean;
}

async function fingerprint(value: string): Promise<string> {
  const bytes = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(value));
  return Array.from(new Uint8Array(bytes), (byte) => byte.toString(16).padStart(2, "0")).join("");
}

export function streamItems(items: unknown): StreamItem[] {
  if (!Array.isArray(items)) return [];
  return items.flatMap((item: unknown) => {
    const parsed = ItemSchema.safeParse(item);
    return parsed.success ? [parsed.data] : [];
  });
}

export async function stuckEvents(items: readonly StreamItem[], activeRunId?: string): Promise<StuckEvent[]> {
  const events = await Promise.all(items.map(async (item): Promise<StuckEvent | undefined> => {
    if (activeRunId && item.runId && item.runId !== activeRunId) return undefined;
    if (item.status !== "completed" && item.status !== "failed") return undefined;
    const command = item.type === "command_execution";
    const edit = item.type === "file_change" || item.type === "file_edit";
    if (!command && !edit) return undefined;
    const firstLine = item.text?.split("\n", 1)[0];
    const candidate = command ? firstLine : item.title ?? firstLine;
    const complete = candidate && candidate.length <= MAX_IDENTITY_LENGTH
      && !(item.textTruncated && !item.text?.includes("\n") && (command || !item.title));
    const identity = complete && (!command || candidate.startsWith("$ ")) ? candidate : undefined;
    if (!command && !identity) return undefined;
    return { id: item.itemId, at: item.createdAt ?? item.updatedAt, kind: command ? "command" : "edit",
      identity: await fingerprint(identity ?? item.itemId), failed: item.status === "failed" };
  }));
  return events.filter((event): event is StuckEvent => event !== undefined);
}
