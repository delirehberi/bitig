import { D1Storage, T3D1Store } from "@bitig/storage-d1";
import type { Context } from "hono";
import type { AppEnv } from "../index";
import { publishRealtimeEvent, withRealtimeBroadcast } from "../realtime";
import type { StorageGuardOptions } from "./guard-options";
import { withUserAndRoleGuard } from "./storage-guard";

export function configureScopedStorage(c: Context<AppEnv>, guard: StorageGuardOptions, orgId: string): void {
  // Only a session cookie means a person acting in the web UI; tokens are agents and scripts.
  const excludeUserId = c.get("sessionId") ? c.get("user")?.id : undefined;
  const baseStorage = c.get("customStorageFactory")
    ? c.get("storage")
    : withRealtimeBroadcast(new D1Storage({ db: c.env.DB, bucket: c.env.ATTACHMENTS, orgId }), (event, previous) =>
        publishRealtimeEvent(c.env, event, orgId, { previous, excludeUserId }),
      );
  c.set(
    "storage",
    withUserAndRoleGuard(baseStorage, {
      ...guard,
      beforeDeleteProject: (projectId) => new T3D1Store(c.env.DB, orgId).assertProjectIdle(projectId),
    }),
  );
}
