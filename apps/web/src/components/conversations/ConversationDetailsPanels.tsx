import { X } from "lucide-react";
import { ConversationDetails, type ConversationDetailsProps } from "./ConversationDetails";

const ICON_SIZE = 14;

export interface ConversationDetailsPanelsProps {
  readonly details: ConversationDetailsProps;
  readonly isRailOpen: boolean;
  readonly isSheetOpen: boolean;
  readonly onCloseSheet: () => void;
}

/** The conversation details as the desktop side rail and as the phone's bottom sheet (#BIT-272). */
export function ConversationDetailsPanels({
  details,
  isRailOpen,
  isSheetOpen,
  onCloseSheet,
}: ConversationDetailsPanelsProps) {
  return (
    <>
      {isRailOpen && (
        <aside
          aria-label="Conversation details"
          className="hidden min-h-0 w-72 shrink-0 flex-col overflow-y-auto border-l border-rule bg-paper-2 p-4 md:flex"
        >
          <ConversationDetails {...details} />
        </aside>
      )}

      {isSheetOpen && (
        <aside
          aria-label="Conversation details"
          className="fixed inset-x-0 bottom-0 z-40 flex max-h-[75dvh] flex-col overflow-y-auto rounded-t-lg border-t border-rule bg-paper p-4 shadow-lg md:hidden"
        >
          <div className="mb-3 flex items-center justify-between">
            <span className="text-xs font-semibold uppercase tracking-wider text-ink-3">Details</span>
            <button
              type="button"
              onClick={onCloseSheet}
              aria-label="Close conversation details"
              className="rounded-md p-1 text-ink-3 hover:text-ink"
            >
              <X size={ICON_SIZE} aria-hidden="true" />
            </button>
          </div>
          <ConversationDetails {...details} />
        </aside>
      )}
    </>
  );
}
