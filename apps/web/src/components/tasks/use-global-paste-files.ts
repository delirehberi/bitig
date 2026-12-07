import { useEffect } from "react";
import { extractFilesFromClipboard, shouldIgnoreGlobalPaste } from "./attachment-utils";

export function useGlobalPasteFiles(disabled: boolean, onFiles: (files: File[]) => void): void {
  useEffect(() => {
    if (disabled) return;
    function handlePaste(e: ClipboardEvent) {
      if (shouldIgnoreGlobalPaste(e)) return;
      const files = extractFilesFromClipboard(e.clipboardData);
      if (files.length === 0) return;
      e.preventDefault();
      onFiles(files);
    }
    document.addEventListener("paste", handlePaste);
    return () => {
      document.removeEventListener("paste", handlePaste);
    };
  }, [disabled, onFiles]);
}
