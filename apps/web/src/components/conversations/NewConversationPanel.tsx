import { useState } from "react";
import { ArrowLeft, Info, PanelRightClose, PanelRightOpen } from "lucide-react";
import {
  DEFAULT_PROJECT_T3_WORKSPACE_STRATEGY,
  type Project,
  type ProjectT3Thread,
  type T3ModelSelection,
} from "@bitig/core";
import { startIdeaT3Thread, startProjectT3Thread } from "../../services/t3";
import { T3ModelPicker } from "../tasks/T3ModelPicker";
import { ConversationComposer } from "./ConversationComposer";
import { errorMessage } from "./conversation-model";
import { useT3Capabilities, type CapabilitiesTarget } from "./useT3Capabilities";

const RAIL_ICON_SIZE = 12;
/** The project picker value for a conversation without a project (#BIT-277). */
const NO_PROJECT_VALUE = "";

export interface NewConversationPanelProps {
  readonly projects: readonly Project[];
  /** The selected project ID, `""` for "No project (just an idea)", or `undefined` to default to the first project. */
  readonly defaultProjectId: string | undefined;
  /** Pre-filled first message, e.g. task code and description from "Discuss this task" (#BIT-274). */
  readonly initialDraft?: string | undefined;
  readonly readyProjectIds: ReadonlySet<string>;
  /** The host conversations without a project run on; `undefined` while no ideas workspace is usable (#BIT-277). */
  readonly ideasHostId: string | undefined;
  readonly onCreated: (thread: ProjectT3Thread, prompt: string) => void;
  readonly onBack: () => void;
  readonly onProjectChange?: ((project: Project | undefined) => void) | undefined;
  readonly hasDetails?: boolean | undefined;
  readonly isRailOpen?: boolean | undefined;
  readonly onToggleRail?: (() => void) | undefined;
  readonly onOpenDetails?: (() => void) | undefined;
}

interface ResolvedNewConversationTarget {
  readonly projectId: string;
  readonly isIdea: boolean;
  readonly isReady: boolean;
  readonly capabilitiesTarget: CapabilitiesTarget | undefined;
  readonly notice: string | undefined;
}

function resolveCapabilitiesTarget(
  isReady: boolean,
  isIdea: boolean,
  projectId: string,
  ideasHostId: string | undefined,
): CapabilitiesTarget | undefined {
  if (!isReady) return undefined;
  return isIdea && ideasHostId !== undefined ? { hostId: ideasHostId } : { projectId };
}

function resolveUnreadyNotice(isReady: boolean, isIdea: boolean, project: Project | undefined): string | undefined {
  if (isReady) return undefined;
  if (isIdea) {
    return "Ask an organisation owner to choose an ideas workspace in Settings to start a conversation without a project.";
  }
  return project ? `Map "${project.name}" to a T3 project in Settings to start a conversation.` : undefined;
}

function resolveNewConversationTarget(
  props: NewConversationPanelProps,
  chosenProjectId: string | undefined,
): ResolvedNewConversationTarget {
  const projectId = chosenProjectId ?? props.defaultProjectId ?? props.projects[0]?.id ?? NO_PROJECT_VALUE;
  const project = props.projects.find((item) => item.id === projectId);
  const isIdea = projectId === NO_PROJECT_VALUE;
  const isReady = isIdea
    ? props.ideasHostId !== undefined
    : project !== undefined && props.readyProjectIds.has(project.id);
  return {
    projectId,
    isIdea,
    isReady,
    capabilitiesTarget: resolveCapabilitiesTarget(isReady, isIdea, projectId, props.ideasHostId),
    notice: resolveUnreadyNotice(isReady, isIdea, project),
  };
}

function startPlanningThread(
  isIdea: boolean,
  projectId: string,
  prompt: string,
  selection: T3ModelSelection | null,
): Promise<ProjectT3Thread> {
  const modelSelection = selection ? { modelSelection: selection } : {};
  if (isIdea) return startIdeaT3Thread({ prompt, ...modelSelection });
  return startProjectT3Thread(projectId, {
    prompt,
    mode: "planning",
    workspaceStrategy: DEFAULT_PROJECT_T3_WORKSPACE_STRATEGY,
    ...modelSelection,
  });
}

interface NewConversationHeaderProps {
  readonly onBack: () => void;
  readonly hasDetails: boolean;
  readonly isRailOpen: boolean;
  readonly onToggleRail: (() => void) | undefined;
  readonly onOpenDetails: (() => void) | undefined;
}

function NewConversationHeader(props: NewConversationHeaderProps) {
  const { onBack, hasDetails, isRailOpen, onToggleRail, onOpenDetails } = props;
  return (
    <header className="flex shrink-0 items-center justify-between gap-2 border-b border-rule bg-paper px-4 py-3 md:px-6">
      <div className="flex items-center gap-2">
        <button
          type="button"
          onClick={onBack}
          aria-label="Back to conversations"
          className="inline-flex shrink-0 items-center justify-center rounded-md p-1.5 text-ink-2 hover:bg-paper-3 md:hidden"
        >
          <ArrowLeft size={16} aria-hidden="true" />
        </button>
        <h2 className="m-0 font-display text-sm font-bold text-ink">New planning conversation</h2>
      </div>
      {hasDetails && (
        <div className="flex items-center gap-1.5">
          {onOpenDetails && (
            <button
              type="button"
              onClick={onOpenDetails}
              aria-label="Show conversation details"
              className="inline-flex items-center gap-1 rounded-md border border-rule bg-paper px-2 py-1 text-2xs text-ink-2 hover:bg-paper-3 md:hidden"
            >
              <Info size={RAIL_ICON_SIZE} aria-hidden="true" />
              Details
            </button>
          )}
          {onToggleRail && (
            <button
              type="button"
              onClick={onToggleRail}
              aria-expanded={isRailOpen}
              aria-label={isRailOpen ? "Hide details panel" : "Show details panel"}
              className="hidden items-center gap-1 rounded-md border border-rule bg-paper px-2 py-1 text-2xs text-ink-2 hover:bg-paper-3 md:inline-flex"
            >
              {isRailOpen ? (
                <PanelRightClose size={RAIL_ICON_SIZE} aria-hidden="true" />
              ) : (
                <PanelRightOpen size={RAIL_ICON_SIZE} aria-hidden="true" />
              )}
              {isRailOpen ? "Hide details" : "Details"}
            </button>
          )}
        </div>
      )}
    </header>
  );
}

function ProjectPickerField({
  projects,
  projectId,
  disabled,
  onSelect,
}: {
  readonly projects: readonly Project[];
  readonly projectId: string;
  readonly disabled: boolean;
  readonly onSelect: (nextId: string) => void;
}) {
  return (
    <div className="flex flex-col gap-1">
      <label htmlFor="new-conversation-project" className="text-2xs font-semibold uppercase tracking-wider text-ink-3">
        Project
      </label>
      <select
        id="new-conversation-project"
        value={projectId}
        disabled={disabled}
        onChange={(event) => {
          onSelect(event.target.value);
        }}
        className="w-full max-w-sm rounded-md border border-rule bg-paper px-2.5 py-1.5 text-sm text-ink focus-visible:outline-focus"
      >
        <option value={NO_PROJECT_VALUE}>No project (just an idea)</option>
        {projects.map((item) => (
          <option key={item.id} value={item.id}>
            {item.key ? `${item.key} \u00b7 ${item.name}` : item.name}
          </option>
        ))}
      </select>
    </div>
  );
}

interface NewConversationDockProps {
  readonly projects: readonly Project[];
  readonly target: ResolvedNewConversationTarget;
  readonly initialDraft: string;
  readonly onCreated: (thread: ProjectT3Thread, prompt: string) => void;
  readonly onSelectProject: (nextId: string) => void;
}

function useNewConversationForm(
  initialDraft: string,
  target: ResolvedNewConversationTarget,
  onCreated: (thread: ProjectT3Thread, prompt: string) => void,
) {
  const [draft, setDraft] = useState(initialDraft);
  const [selection, setSelection] = useState<T3ModelSelection | null>(null);
  const [isSending, setIsSending] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function start() {
    const prompt = draft.trim();
    if (prompt === "" || isSending || !target.isReady) return;
    setIsSending(true);
    setError(null);
    try {
      onCreated(await startPlanningThread(target.isIdea, target.projectId, prompt, selection), prompt);
    } catch (err: unknown) {
      setError(errorMessage(err, "Could not start the conversation."));
    } finally {
      setIsSending(false);
    }
  }

  return { draft, setDraft, selection, setSelection, isSending, error, start };
}

function NewConversationDock(props: NewConversationDockProps) {
  const { projects, target, onSelectProject } = props;
  const form = useNewConversationForm(props.initialDraft, target, props.onCreated);
  const capabilities = useT3Capabilities(target.capabilitiesTarget);

  return (
    <ConversationComposer
      id="new-conversation-message"
      label="First message of the new conversation"
      placeholder="What would you like to plan? e.g. outline the next milestone\u2026"
      value={form.draft}
      onChange={form.setDraft}
      onSubmit={() => {
        void form.start();
      }}
      submitLabel="Start conversation"
      isSubmitting={form.isSending}
      submitDisabled={form.draft.trim() === "" || !target.isReady}
      error={form.error}
      notice={target.notice}
      leading={
        <ProjectPickerField
          projects={projects}
          projectId={target.projectId}
          disabled={form.isSending}
          onSelect={(nextId) => {
            form.setSelection(null);
            onSelectProject(nextId);
          }}
        />
      }
      toolbar={
        target.isReady && capabilities.length > 0 ? (
          <T3ModelPicker
            idSuffix="new-conversation"
            label="Model"
            keepLabel="Default T3 model"
            capabilities={capabilities}
            value={form.selection}
            onChange={form.setSelection}
            disabled={form.isSending}
          />
        ) : undefined
      }
    />
  );
}

/**
 * Starts a planning conversation: the person picks a project and model, then types the first message.
 * The T3 thread is created in planning mode (#BIT-270) and the caller opens it (#BIT-272).
 */
export function NewConversationPanel(props: NewConversationPanelProps) {
  const [chosenProjectId, setChosenProjectId] = useState<string | undefined>(undefined);
  const target = resolveNewConversationTarget(props, chosenProjectId);

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <NewConversationHeader
        onBack={props.onBack}
        hasDetails={props.hasDetails ?? false}
        isRailOpen={props.isRailOpen ?? true}
        onToggleRail={props.onToggleRail}
        onOpenDetails={props.onOpenDetails}
      />
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4 md:px-6">
        <p className="m-0 max-w-prose text-sm text-ink-2">
          {target.isIdea
            ? "The agent helps you think an idea through. When it is ready, ask it to draft a project with its first tasks."
            : "The agent reads the project and helps you plan it. It does not edit files, and any tasks it drafts wait for your approval in Bitig."}
        </p>
      </div>
      <NewConversationDock
        projects={props.projects}
        target={target}
        initialDraft={props.initialDraft ?? ""}
        onCreated={props.onCreated}
        onSelectProject={(nextId) => {
          setChosenProjectId(nextId);
          props.onProjectChange?.(props.projects.find((item) => item.id === nextId));
        }}
      />
    </div>
  );
}
