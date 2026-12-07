import { useCallback, useState } from "react";
import type { Project, T3ThreadMessage } from "@bitig/core";
import { navigate, type ConversationsRoute } from "../../routing/router";
import { DEFAULT_CONVERSATION_FILTERS, newConversationHref, type ConversationFilters } from "./conversation-model";
import type { ProjectSelectionState } from "./conversation-page-helpers";

interface ActiveMessagesSnapshot {
  readonly threadId: string;
  readonly messages: readonly T3ThreadMessage[];
}

interface ComposingProjectSnapshot {
  readonly panelKey: string;
  readonly project: Project | undefined;
}

export function useConversationsUiState() {
  const [isComposing, setIsComposing] = useState(false);
  const [isRailOpen, setIsRailOpen] = useState(true);
  const [isSheetOpen, setIsSheetOpen] = useState(false);
  const [filters, setFilters] = useState<ConversationFilters>(DEFAULT_CONVERSATION_FILTERS);
  const [projectFilterHref, setProjectFilterHref] = useState<string | null>(null);
  const [activeMessages, setActiveMessages] = useState<ActiveMessagesSnapshot | null>(null);
  const [composingProjectState, setComposingProjectState] = useState<ComposingProjectSnapshot | null>(null);
  const handleMessagesChange = useCallback((loadedThreadId: string, messages: readonly T3ThreadMessage[]) => {
    setActiveMessages({ threadId: loadedThreadId, messages });
  }, []);

  return {
    isComposing,
    setIsComposing,
    isRailOpen,
    setIsRailOpen,
    isSheetOpen,
    setIsSheetOpen,
    filters,
    setFilters,
    projectFilterHref,
    setProjectFilterHref,
    activeMessages,
    handleMessagesChange,
    composingProjectState,
    setComposingProjectState,
  };
}

export function createUiCallbacks(options: {
  readonly route: ConversationsRoute;
  readonly discussRef: string | undefined;
  readonly selection: ProjectSelectionState;
  readonly panelKey: string;
  readonly ui: ReturnType<typeof useConversationsUiState>;
}) {
  const { route, discussRef, selection, panelKey, ui } = options;
  return {
    toggleRail: () => {
      ui.setIsRailOpen((open) => !open);
    },
    openSheet: () => {
      ui.setIsSheetOpen(true);
    },
    closeSheet: () => {
      ui.setIsSheetOpen(false);
    },
    setComposingProject: (project: Project | undefined) => {
      ui.setComposingProjectState({ panelKey, project });
    },
    handleMessagesChange: ui.handleMessagesChange,
    handleFiltersChange: (next: ConversationFilters) => {
      ui.setFilters(next);
      if (next.projectId === "all") ui.setProjectFilterHref(null);
    },
    handleStartNew: () => {
      ui.setIsComposing(true);
      if (route.threadId !== undefined || discussRef !== undefined) {
        const nextHref = newConversationHref(selection.selectedProject);
        if (selection.isNoProjectSelected) ui.setProjectFilterHref(nextHref);
        navigate(nextHref);
      }
    },
    handleSelectExisting: () => {
      ui.setIsComposing(false);
    },
  };
}
