import { eq } from "drizzle-orm";
import { drizzle, type DrizzleD1Database } from "drizzle-orm/d1";
import { ApprovalGateSettingsSchema, type ApprovalGateSettings } from "@bitig/core";
import { projectApprovalGates, taskApprovalGates } from "./approval-gate-schema";

export interface SaveApprovalGatesInput {
  readonly gates: ApprovalGateSettings;
  readonly actor: string;
  /** Epoch milliseconds. */
  readonly now: number;
}

/** A stored value that no longer parses (e.g. a gate since removed) reads as no settings. */
function parseGates(raw: unknown): ApprovalGateSettings {
  const parsed = ApprovalGateSettingsSchema.safeParse(raw);
  return parsed.success ? parsed.data : {};
}

/**
 * Worker-only D1 store for approval gate settings (#BIT-288). It does not scope by organisation:
 * callers check access to the project or task through the organisation-scoped storage first.
 */
export class D1ApprovalGateStore {
  private readonly db: DrizzleD1Database;

  constructor(d1: D1Database) {
    this.db = drizzle(d1);
  }

  async getProject(projectId: string): Promise<ApprovalGateSettings> {
    const row = await this.db
      .select({ gates: projectApprovalGates.gates })
      .from(projectApprovalGates)
      .where(eq(projectApprovalGates.projectId, projectId))
      .get();
    return row ? parseGates(row.gates) : {};
  }

  async getTask(taskId: string): Promise<ApprovalGateSettings> {
    const row = await this.db
      .select({ gates: taskApprovalGates.gates })
      .from(taskApprovalGates)
      .where(eq(taskApprovalGates.taskId, taskId))
      .get();
    return row ? parseGates(row.gates) : {};
  }

  async saveProject(projectId: string, { gates, actor, now }: SaveApprovalGatesInput): Promise<ApprovalGateSettings> {
    const values = { gates: ApprovalGateSettingsSchema.parse(gates), updatedBy: actor, updatedAt: now };
    await this.db
      .insert(projectApprovalGates)
      .values({ projectId, ...values })
      .onConflictDoUpdate({ target: projectApprovalGates.projectId, set: values });
    return values.gates;
  }

  /** Saves a task's overrides; an empty set removes them so the task follows its project. */
  async saveTask(taskId: string, { gates, actor, now }: SaveApprovalGatesInput): Promise<ApprovalGateSettings> {
    const parsed = ApprovalGateSettingsSchema.parse(gates);
    if (Object.keys(parsed).length === 0) {
      await this.db.delete(taskApprovalGates).where(eq(taskApprovalGates.taskId, taskId));
      return parsed;
    }
    const values = { gates: parsed, updatedBy: actor, updatedAt: now };
    await this.db
      .insert(taskApprovalGates)
      .values({ taskId, ...values })
      .onConflictDoUpdate({ target: taskApprovalGates.taskId, set: values });
    return parsed;
  }
}
