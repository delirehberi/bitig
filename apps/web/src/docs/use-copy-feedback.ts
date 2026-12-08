import { useEffect, useState } from "react";

const COPY_FEEDBACK_MS = 1500;

export type CopyState = "idle" | "copied" | "failed";

/** Copies text to the clipboard and reports the outcome for a short, self-resetting label. */
export function useCopyFeedback(): {
  readonly copyState: CopyState;
  readonly copyText: (text: string) => Promise<void>;
} {
  const [copyState, setCopyState] = useState<CopyState>("idle");

  useEffect(() => {
    if (copyState === "idle") return;
    const timer = window.setTimeout(() => {
      setCopyState("idle");
    }, COPY_FEEDBACK_MS);
    return () => {
      window.clearTimeout(timer);
    };
  }, [copyState]);

  async function copyText(text: string): Promise<void> {
    try {
      await navigator.clipboard.writeText(text);
      setCopyState("copied");
    } catch {
      setCopyState("failed");
    }
  }

  return { copyState, copyText };
}
