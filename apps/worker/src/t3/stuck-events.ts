import { z } from "zod";

const MAX_IDENTITY_LENGTH = 16_000;
const ItemSchema = z.object({
  itemId: z.string(),
  type: z.string(),
  updatedAt: z.iso.datetime(),
  createdAt: z.iso.datetime().optional(),
  runId: z.string().optional(),
  status: z.string().optional(),
  text: z.string().optional(),
  title: z.string().nullable().optional(),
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

const EVENT_KINDS: ReadonlyMap<string, StuckEvent["kind"]> = new Map([
  ["command_execution", "command"],
  ["file_change", "edit"],
  ["file_edit", "edit"],
]);

/** The first line of the item's text, unless T3 cut the text off within it. */
function readFirstLine({ text = "", textTruncated }: StreamItem): string | undefined {
  const isCutOff = textTruncated === true && !text.includes("\n");
  return isCutOff ? undefined : text.split("\n", 1)[0];
}

/** The whole command line or file name, or `undefined` when the item does not hold it. */
function readIdentity(item: StreamItem, kind: StuckEvent["kind"]): string | undefined {
  const title = kind === "edit" ? item.title : undefined;
  const identity = title ?? readFirstLine(item);
  if (!identity || identity.length > MAX_IDENTITY_LENGTH) return undefined;
  return kind === "edit" || identity.startsWith("$ ") ? identity : undefined;
}

function isFromOtherRun(item: StreamItem, activeRunId: string | undefined): boolean {
  return Boolean(activeRunId && item.runId) && item.runId !== activeRunId;
}

async function toStuckEvent(item: StreamItem): Promise<StuckEvent | undefined> {
  if (item.status !== "completed" && item.status !== "failed") return undefined;
  const kind = EVENT_KINDS.get(item.type);
  if (!kind) return undefined;
  const identity = readIdentity(item, kind);
  if (kind === "edit" && !identity) return undefined;
  return {
    id: item.itemId,
    at: item.createdAt ?? item.updatedAt,
    kind,
    identity: await fingerprint(identity ?? item.itemId),
    failed: item.status === "failed",
  };
}

export async function stuckEvents(items: readonly StreamItem[], activeRunId?: string): Promise<StuckEvent[]> {
  const events = await Promise.all(items.filter((item) => !isFromOtherRun(item, activeRunId)).map(toStuckEvent));
  return events.filter((event) => event !== undefined);
}
