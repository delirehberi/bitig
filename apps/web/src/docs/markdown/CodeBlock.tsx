import { Check, Copy } from "lucide-react";
import { useCopyFeedback, type CopyState } from "../use-copy-feedback";

const DEFAULT_CODE_LANGUAGE = "text";

const COPY_LABELS: Readonly<Record<CopyState, string>> = {
  idle: "Copy",
  copied: "Copied",
  failed: "Copy failed",
};

/** A monochrome code block with a language pill and a copy button; no syntax highlighter. */
export function CodeBlock({ language, code }: { readonly language: string; readonly code: string }) {
  const { copyState, copyText } = useCopyFeedback();
  const Icon = copyState === "copied" ? Check : Copy;

  return (
    <figure className="my-5 overflow-hidden rounded-md border border-rule bg-paper-2">
      <figcaption className="flex items-center justify-between gap-3 border-b border-rule px-3 py-1.5">
        <span className="rounded-sm border border-rule px-1.5 font-mono text-[11px] uppercase text-ink-3">
          {language || DEFAULT_CODE_LANGUAGE}
        </span>
        <button
          type="button"
          onClick={() => {
            void copyText(code);
          }}
          className="inline-flex items-center gap-1.5 rounded-sm px-2 py-1 text-xs font-semibold text-ink-2 transition-colors hover:bg-paper-3 hover:text-ink focus-visible:outline-focus"
        >
          <Icon size={14} aria-hidden="true" />
          <span aria-live="polite">{COPY_LABELS[copyState]}</span>
        </button>
      </figcaption>
      <pre className="overflow-x-auto p-4 font-mono text-[13px] leading-relaxed text-ink">
        <code>{code}</code>
      </pre>
    </figure>
  );
}
