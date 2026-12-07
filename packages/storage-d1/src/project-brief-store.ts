export interface StoredProjectBrief {
  readonly body: string;
  readonly generatedAt: number;
  readonly pinned: boolean;
  /** Last memory change for the project, or null when memory has never changed. */
  readonly dirtyAt: number | null;
}

interface ProjectBriefRow {
  readonly body: string;
  readonly generatedAt: number;
  readonly pinned: number;
  readonly dirtyAt: number | null;
}

/** Reads and writes a project's brief. Pinning is enforced in SQL so a person's edit is never overwritten. */
export class D1ProjectBriefStore {
  constructor(private readonly d1: D1Database) {}

  async get(projectId: string): Promise<StoredProjectBrief | null> {
    const row = await this.d1
      .prepare(
        `SELECT b.body AS body, b.generated_at AS generatedAt, b.pinned AS pinned, s.dirty_at AS dirtyAt
       FROM project_briefs b LEFT JOIN project_brief_state s ON s.project_id = b.project_id
       WHERE b.project_id = ?`,
      )
      .bind(projectId)
      .first<ProjectBriefRow>();
    if (!row) return null;
    return { body: row.body, generatedAt: row.generatedAt, pinned: row.pinned === 1, dirtyAt: row.dirtyAt };
  }

  /** Stores a generated brief unless a person pinned one meanwhile. Returns false when the pin won. */
  async saveGenerated(projectId: string, body: string, generatedAt: number): Promise<boolean> {
    const result = await this.d1
      .prepare(
        `INSERT INTO project_briefs (project_id, body, generated_at, pinned) VALUES (?, ?, ?, 0)
       ON CONFLICT (project_id) DO UPDATE SET body = excluded.body, generated_at = excluded.generated_at
       WHERE project_briefs.pinned = 0`,
      )
      .bind(projectId, body, generatedAt)
      .run();
    return result.meta.changes > 0;
  }

  /** Stores a person's edit as a pinned brief. It stays until `unpin` removes it. */
  async savePinned(projectId: string, body: string, editedAt: number): Promise<void> {
    await this.d1
      .prepare(
        `INSERT INTO project_briefs (project_id, body, generated_at, pinned) VALUES (?, ?, ?, 1)
       ON CONFLICT (project_id) DO UPDATE SET body = excluded.body, generated_at = excluded.generated_at, pinned = 1`,
      )
      .bind(projectId, body, editedAt)
      .run();
  }

  /** Removes a pinned brief so the next run regenerates it from memory. A generated brief is left alone. */
  async unpin(projectId: string): Promise<void> {
    await this.d1.prepare("DELETE FROM project_briefs WHERE project_id = ? AND pinned = 1").bind(projectId).run();
  }
}
