import type { Project } from "@bitig/core";
import type { ConversationsRoute } from "../../routing/router";
import { ConversationDetailsPanels } from "./ConversationDetailsPanels";
import { ConversationsMainPane } from "./ConversationsMainPane";
import { ConversationsSidebar } from "./ConversationsSidebar";
import { useConversationsPageModel } from "./useConversationsPageModel";
import type { ConversationTaskSource } from "./useTaskReview";

export interface ConversationsPageProps {
  readonly route: ConversationsRoute;
  /** Active projects; archived projects are not shown. */
  readonly projects: readonly Project[];
  readonly isProjectsLoading: boolean;
  readonly taskSource: ConversationTaskSource;
  /** Reloads the projects after one was created from a conversation (#BIT-277). */
  readonly onProjectsChanged: () => Promise<void>;
}

/**
 * The full-page Conversations screen (#BIT-272, #BIT-273, #BIT-274, #BIT-350): a filterable
 * conversation list with a project selector and pinned threads on top, the open conversation as
 * the only scrolling main column, and a collapsible details rail. On phones the list and the
 * conversation are separate screens, and the details rail becomes a sheet.
 */
export function ConversationsPage(props: ConversationsPageProps) {
  const model = useConversationsPageModel(props);

  return (
    <div className="flex min-h-0 flex-1">
      <ConversationsSidebar model={model} />
      <ConversationsMainPane model={model} />
      {model.railDetails && (
        <ConversationDetailsPanels
          details={model.railDetails}
          isRailOpen={model.isRailOpen}
          isSheetOpen={model.isSheetOpen}
          onCloseSheet={model.closeSheet}
        />
      )}
    </div>
  );
}
