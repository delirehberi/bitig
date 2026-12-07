import { useEffect, useState } from "react";
import { useRealtimeEvent } from "./useRealtime";

const NOTICE_DURATION_MS = 6000;

export function useRunControlNotice(runId: string | undefined): string | undefined {
  const [notice, setNotice] = useState<{ runId: string; text: string; at: string } | null>(null);
  useRealtimeEvent((event) => {
    if (event.type !== "run_milestone.saved" || event.milestone.runId !== runId) return;
    const { detail, createdAt } = event.milestone;
    if (detail.kind === "steered") setNotice({ runId, text: `Steered · ${detail.text}`, at: createdAt });
    if (detail.kind === "resumed") setNotice({ runId, text: "Run resumed", at: createdAt });
    if (detail.kind === "stopped") setNotice({ runId, text: `Stopped by ${detail.actor}`, at: createdAt });
  });
  useEffect(() => {
    if (!notice) return;
    const timeout = window.setTimeout(() => {
      setNotice(null);
    }, NOTICE_DURATION_MS);
    return () => {
      window.clearTimeout(timeout);
    };
  }, [notice]);
  return notice?.runId === runId ? notice?.text : undefined;
}
