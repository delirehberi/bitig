import { useEffect, useRef, useState } from "react";

/** When `needsHuman` was cleared while the page was open, for the timeline entry. */
export function useNeedsHumanClearedAt(needsHuman: string | undefined): string | null {
  const [needsHumanClearedAt, setNeedsHumanClearedAt] = useState<string | null>(null);
  const prevNeedsHumanRef = useRef<string | undefined>(needsHuman);

  useEffect(() => {
    if (prevNeedsHumanRef.current !== undefined && needsHuman === undefined) {
      setNeedsHumanClearedAt(new Date().toISOString());
    }
    prevNeedsHumanRef.current = needsHuman;
  }, [needsHuman]);

  return needsHumanClearedAt;
}
