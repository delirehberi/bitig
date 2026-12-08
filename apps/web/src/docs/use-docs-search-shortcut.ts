import { useEffect } from "react";

const SEARCH_SHORTCUT_KEY = "k";

/** Calls `onOpen` for Cmd+K (macOS) or Ctrl+K (elsewhere). */
export function useDocsSearchShortcut(onOpen: () => void): void {
  useEffect(() => {
    function handleKeyDown(event: KeyboardEvent): void {
      if (!(event.metaKey || event.ctrlKey) || event.key.toLowerCase() !== SEARCH_SHORTCUT_KEY) return;
      event.preventDefault();
      onOpen();
    }
    window.addEventListener("keydown", handleKeyDown);
    return () => {
      window.removeEventListener("keydown", handleKeyDown);
    };
  }, [onOpen]);
}
