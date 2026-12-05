import { useCallback, useEffect, useRef, useState } from "react";
import { AlertTriangle, ExternalLink, FolderOpen, GitBranch, RefreshCw, Send, Server, Terminal } from "lucide-react";
import {
  DEFAULT_PROJECT_T3_WORKSPACE_STRATEGY,
  isActiveAgentRunState,
  type Project,
  type ProjectT3Thread,
  type T3ConnectionStatus,
  type T3HostConnectionStatus,
  type T3ModelCapability,
  type T3ModelSelection,
  type T3ProjectMapping,
  type T3WorkspaceStrategy,
} from "@bitig/core";
import { formatFullTimestamp, formatTimeAgo } from "../../domain/time-ago";
import { Link } from "../../routing/Link";
import { hrefFor } from "../../routing/router";
import * as t3Service from "../../services/t3";
import {
  fetchProjectT3Threads,
  fetchT3Capabilities,
  fetchT3Connection,
  fetchT3ProjectMappings,
  settleProjectT3Thread,
  startProjectT3Thread,
} from "../../services/t3";
import {
  errorMessage,
  projectRouteKey,
  safeHttpUrl,
} from "../conversations/conversation-model";
import { T3ModelPicker } from "../tasks/T3ModelPicker";
import { ProjectHostFolder } from "./ProjectHostFolder";
import { STATE_BADGE_CLASSES, STATE_LABELS } from "../tasks/t3-run-state";

const ICON_SIZE = 12;

interface ProjectT3PanelProps {
  readonly project: Project;
  /** Focuses the message box on mount, e.g. when opened from the project card's Message action. */
  readonly focusComposer?: boolean | undefined;
  /** Shows the owner's register/unregister controls for the project's host folder (#BIT-148). */
  readonly canManageHostFolder?: boolean | undefined;
  /** Count of active T3 sessions running on this project (#BIT-152). */
  readonly activeSessionsCount?: number | undefined;
  /** Notifies the parent when the project's host folder mapping changes (#BIT-152). */
  readonly onMappingChange?: ((mapping: T3ProjectMapping | undefined) => void) | undefined;
}

/** Ctrl/Cmd+Enter sends, matching the comment box. */
function isSendShortcut(e: React.KeyboardEvent): boolean {
  return e.key === "Enter" && (e.ctrlKey || e.metaKey);
}

interface ThreadItemProps {
  readonly project: Project;
  readonly thread: ProjectT3Thread;
  readonly onSettled: (threadId: string) => void;
}

/** A project thread row: its state, a link that opens it as a conversation, and settling (#BIT-272). */
function ProjectT3ThreadItem({ project, thread, onSettled }: ThreadItemProps) {
  const [isSettling, setIsSettling] = useState(false);
  const [settleError, setSettleError] = useState<string | null>(null);
  const settleController = useRef<AbortController | null>(null);
  useEffect(() => () => settleController.current?.abort(), []);

  async function handleSettle(): Promise<void> {
    if (settleController.current) return;
    const controller = new AbortController();
    settleController.current = controller;
    setIsSettling(true);
    setSettleError(null);
    try {
      if (thread.hostId) {
        await settleProjectT3Thread(project.id, thread.threadId, controller.signal, thread.hostId);
      } else {
        await settleProjectT3Thread(project.id, thread.threadId, controller.signal);
      }
      if (!controller.signal.aborted) onSettled(thread.id);
    } catch (err) {
      if (!controller.signal.aborted) setSettleError(errorMessage(err, "Could not settle T3 thread."));
    } finally {
      settleController.current = null;
      if (!controller.signal.aborted) setIsSettling(false);
    }
  }

  const link = safeHttpUrl(thread.link);
  const conversationHref = hrefFor({
    name: "project_conversations",
    projectKey: projectRouteKey(project),
    threadId: thread.id,
  });

  return (
    <li className="flex flex-col gap-2 rounded-md border border-rule bg-paper p-2.5">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex min-w-0 flex-col gap-0.5">
          <span className="truncate text-xs font-semibold text-ink" title={thread.title}>
            {thread.title}
          </span>
          <span className="text-2xs text-ink-3">
            <time dateTime={thread.startedAt} title={formatFullTimestamp(thread.startedAt)}>
              {formatTimeAgo(thread.startedAt)}
            </time>
            {" · "}
            {thread.mode === "planning"
              ? "planning · project root"
              : thread.workspaceStrategy === "worktree"
                ? "worktree"
                : "project root"}
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <span
            data-testid="project-t3-thread-state"
            className={`inline-flex items-center rounded-pill border px-2 py-0.5 text-2xs font-semibold ${STATE_BADGE_CLASSES[thread.state]}`}
          >
            {STATE_LABELS[thread.state]}
            {thread.model ? ` · ${thread.model}` : ""}
          </span>
          <Link
            href={conversationHref}
            aria-label={`Open "${thread.title}" as a conversation`}
            className="inline-flex items-center gap-1 rounded-md border border-rule bg-paper px-2 py-0.5 text-2xs font-medium text-accent-ink hover:bg-paper-3"
          >
            Open conversation
          </Link>
          {link && (
            <a
              href={link}
              target="_blank"
              rel="noreferrer"
              aria-label={`Open "${thread.title}" in T3`}
              className="inline-flex items-center gap-1 rounded-pill border border-rule bg-paper px-2 py-0.5 text-2xs font-medium text-accent-ink hover:bg-paper-3"
            >
              Open in T3
              <ExternalLink size={11} aria-hidden="true" />
            </a>
          )}
          <button
            type="button"
            disabled={isSettling}
            onClick={() => { void handleSettle(); }}
            className="inline-flex items-center gap-1 rounded-md border border-rule bg-paper px-2 py-0.5 text-2xs text-ink-2 hover:bg-paper-3 disabled:opacity-50"
          >
            {isSettling ? "Settling…" : "Settle"}
          </button>
        </div>
      </div>

      {settleError && <p role="alert" className="text-xs text-danger">{settleError}</p>}

      {(thread.state === "failed" || thread.state === "stopped") && thread.stopReason && (
        <div
          data-testid="project-t3-thread-stop-reason"
          className="flex items-start gap-2 rounded-md border border-danger/30 bg-danger-soft px-2.5 py-1.5 text-xs text-danger"
        >
          <AlertTriangle size={13} aria-hidden="true" className="mt-0.5 shrink-0" />
          <span>{thread.stopReason}</span>
        </div>
      )}
    </li>
  );
}

/**
 * Sends messages to a project's T3 workspace without a task (#BIT-127), e.g. to check the
 * environment, and lists the threads Bitig started for the project with follow-ups and model switching.
 */
export function ProjectT3Panel({
  project,
  focusComposer = false,
  canManageHostFolder = false,
  activeSessionsCount = 0,
  onMappingChange,
}: ProjectT3PanelProps) {
  const [connection, setConnection] = useState<T3ConnectionStatus | null>(null);
  const [hosts, setHosts] = useState<T3HostConnectionStatus[]>([]);
  const [mapping, setMapping] = useState<T3ProjectMapping | undefined>(undefined);
  const [capabilities, setCapabilities] = useState<T3ModelCapability[]>([]);
  const [threads, setThreads] = useState<ProjectT3Thread[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [draft, setDraft] = useState("");
  const [selection, setSelection] = useState<T3ModelSelection | null>(null);
  const [workspace, setWorkspace] = useState<T3WorkspaceStrategy>(DEFAULT_PROJECT_T3_WORKSPACE_STRATEGY);
  const [isSending, setIsSending] = useState(false);
  const [sendError, setSendError] = useState<string | null>(null);
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const settledThreadIds = useRef(new Set<string>());
  // Bumped after the host folder link changes, so threads and capabilities load for the new link.
  const [reloadKey, setReloadKey] = useState(0);

  const hasUsableHost =
    Boolean(connection?.connected && !connection.expired) || hosts.some((h) => !h.expired);
  const isConnected = hasUsableHost;
  const isMapped = mapping !== undefined;
  const isReady = isConnected && isMapped;

  useEffect(() => {
    const controller = new AbortController();
    settledThreadIds.current.clear();
    const loadHostsPromise =
      "fetchT3Hosts" in t3Service && typeof t3Service.fetchT3Hosts === "function"
        ? Promise.resolve(t3Service.fetchT3Hosts(controller.signal)).catch((): T3HostConnectionStatus[] => [])
        : Promise.resolve<T3HostConnectionStatus[]>([]);

    void Promise.all([
      fetchT3Connection(controller.signal, { projectId: project.id }).catch((): T3ConnectionStatus => ({ connected: false })),
      fetchT3ProjectMappings(controller.signal).catch((): T3ProjectMapping[] => []),
      loadHostsPromise,
    ])
      .then(async ([conn, mappings, loadedHosts]) => {
        const safeHosts = Array.isArray(loadedHosts) ? loadedHosts : [];
        const projectMapping = mappings.find((m) => m.projectId === project.id);
        const boundHost = projectMapping?.hostId
          ? safeHosts.find((h) => h.id === projectMapping.hostId)
          : safeHosts.length === 1
            ? safeHosts[0]
            : undefined;
        const hostReady = Boolean(
          (conn.connected && !conn.expired) || (boundHost && !boundHost.expired),
        );
        const ready = hostReady && projectMapping !== undefined;
        const [caps, projectThreads] = ready
          ? await Promise.all([
              fetchT3Capabilities(controller.signal, { projectId: project.id }).catch((): T3ModelCapability[] => []),
              fetchProjectT3Threads(project.id, controller.signal).catch((err: unknown) => {
                if (!controller.signal.aborted) {
                  setLoadError(errorMessage(err, "Could not load project T3 threads."));
                }
                return [];
              }),
            ])
          : [[], []];
        if (controller.signal.aborted) return;
        setConnection(conn);
        setHosts(safeHosts);
        setMapping(projectMapping);
        setCapabilities(caps);
        setThreads(projectThreads);
      })
      .finally(() => {
        if (!controller.signal.aborted) {
          setIsLoading(false);
        }
      });
    return () => {
      controller.abort();
    };
  }, [project.id, reloadKey]);

  useEffect(() => {
    if (focusComposer && !isLoading && isReady) {
      composerRef.current?.focus();
    }
  }, [focusComposer, isLoading, isReady]);

  const refresh = useCallback(async () => {
    setIsRefreshing(true);
    setLoadError(null);
    try {
      const refreshed = await fetchProjectT3Threads(project.id);
      // A refresh started before settlement can still contain the removed thread.
      setThreads(refreshed.filter((thread) => !settledThreadIds.current.has(thread.id)));
    } catch (err: unknown) {
      setLoadError(errorMessage(err, "Could not load project T3 threads."));
    } finally {
      setIsRefreshing(false);
    }
  }, [project.id]);

  async function startThread() {
    const prompt = draft.trim();
    if (prompt === "" || isSending) return;
    setIsSending(true);
    setSendError(null);
    try {
      const thread = await startProjectT3Thread(project.id, {
        prompt,
        workspaceStrategy: workspace,
        ...(selection ? { modelSelection: selection } : {}),
      });
      setThreads((prev) => [thread, ...prev.filter((t) => t.id !== thread.id)]);
      setDraft("");
    } catch (err: unknown) {
      setSendError(errorMessage(err, "Could not start T3 thread."));
    } finally {
      setIsSending(false);
    }
  }

  const boundHost = mapping
    ? mapping.hostId
      ? hosts.find((h) => h.id === mapping.hostId)
      : hosts.length === 1
        ? hosts[0]
        : undefined
    : undefined;
  const boundHostLabel = boundHost
    ? (boundHost.label?.trim() ? boundHost.label.trim() : boundHost.mcpUrl || boundHost.id)
    : connection?.label ?? connection?.mcpUrl;
  const activeThreadCount = threads.filter((t) => isActiveAgentRunState(t.state)).length;
  const effectiveActiveSessions = Math.max(activeSessionsCount, activeThreadCount);

  let gateReason: string | null = null;
  if (!isConnected) {
    gateReason =
      connection?.expired || (hosts.length > 0 && hosts.every((h) => h.expired))
        ? "T3 OAuth token has expired. Reconnect in Settings."
        : "Connect a T3 Code host in Settings to message this project.";
  } else if (!isMapped) {
    gateReason = canManageHostFolder
      ? `Register a folder on the T3 host below, or map "${project.name}" to an existing T3 project in Settings.`
      : `Map project "${project.name}" to a T3 project in Settings first.`;
  }

  return (
    <section
      aria-labelledby="project-t3-heading"
      className="mb-5 flex flex-col gap-3 rounded-md border border-rule bg-paper-2 p-3.5"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3
          id="project-t3-heading"
          className="m-0 flex items-center gap-1.5 text-2xs font-semibold uppercase tracking-wider text-ink-3"
        >
          <Terminal size={ICON_SIZE} aria-hidden="true" />
          Message T3 (no task)
        </h3>
        {isReady && threads.length > 0 && (
          <button
            type="button"
            onClick={() => {
              void refresh();
            }}
            disabled={isRefreshing}
            aria-label="Refresh project T3 threads"
            className="inline-flex items-center gap-1 rounded-md border border-rule bg-paper px-2 py-0.5 text-2xs text-ink-2 hover:bg-paper-3 disabled:opacity-50"
          >
            <RefreshCw size={11} aria-hidden="true" />
            Refresh
          </button>
        )}
      </div>

      {!isLoading && isConnected && canManageHostFolder && (
        <ProjectHostFolder
          project={project}
          mapping={mapping}
          hosts={hosts.length > 0 ? hosts : undefined}
          activeSessionsCount={effectiveActiveSessions}
          onMappingChange={(next) => {
            setMapping(next);
            setThreads([]);
            setReloadKey((key) => key + 1);
            onMappingChange?.(next);
          }}
        />
      )}

      {!isLoading && !canManageHostFolder && mapping && (
        <div
          data-testid="project-bound-host-readonly"
          className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-rule bg-paper px-2.5 py-2 text-xs text-ink-2"
        >
          <div className="flex flex-wrap items-center gap-1.5">
            <FolderOpen size={ICON_SIZE} aria-hidden="true" />
            <span>
              Bound to T3 project <strong className="font-semibold text-ink">{mapping.t3ProjectTitle}</strong>
            </span>
            {(boundHostLabel ?? mapping.hostId) && (
              <span className="inline-flex items-center gap-1 rounded-xs border border-rule bg-paper-2 px-1.5 py-0.5 font-mono text-2xs text-ink">
                <Server size={10} aria-hidden="true" />
                {boundHostLabel ?? mapping.hostId}
              </span>
            )}
          </div>
          {mapping.workspaceRoot && (
            <code className="rounded-xs bg-paper-2 px-1.5 py-0.5 font-mono text-2xs text-ink-2">
              {mapping.workspaceRoot}
            </code>
          )}
        </div>
      )}

      {isLoading ? (
        <p className="m-0 text-xs text-ink-3">Loading T3…</p>
      ) : gateReason ? (
        <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-ink-2">
          <span>{gateReason}</span>
          <Link href={hrefFor({ name: "settings" })} className="text-xs font-semibold text-accent-ink underline">
            Open Settings
          </Link>
        </div>
      ) : (
        <>
          <div className="flex flex-col gap-2">
            <label htmlFor={`project-t3-prompt-${project.id}`} className="sr-only">
              Message for {project.name} in T3
            </label>
            <textarea
              id={`project-t3-prompt-${project.id}`}
              ref={composerRef}
              value={draft}
              rows={3}
              disabled={isSending}
              onChange={(e) => {
                setDraft(e.target.value);
              }}
              onKeyDown={(e) => {
                if (isSendShortcut(e)) {
                  e.preventDefault();
                  void startThread();
                }
              }}
              placeholder="Ask the agent something about this project, e.g. check the environment…"
              className="w-full rounded-md border border-rule bg-paper px-3 py-2 text-sm text-ink placeholder:text-ink-3 focus-visible:outline-focus"
            />
            <div className="flex flex-wrap items-center gap-3">
              {capabilities.length > 0 && (
                <T3ModelPicker
                  idSuffix={`project-new-${project.id}`}
                  label="Model"
                  keepLabel="Default T3 model"
                  capabilities={capabilities}
                  value={selection}
                  onChange={setSelection}
                  disabled={isSending}
                />
              )}
              <label className="inline-flex items-center gap-1.5 text-xs text-ink-2">
                <input
                  type="checkbox"
                  checked={workspace === "worktree"}
                  disabled={isSending}
                  onChange={(e) => {
                    setWorkspace(e.target.checked ? "worktree" : "root");
                  }}
                />
                <GitBranch size={ICON_SIZE} aria-hidden="true" />
                <span>Isolated git worktree</span>
              </label>
            </div>
            {sendError && (
              <div
                role="alert"
                className="flex items-center gap-1.5 rounded-md border border-danger/30 bg-danger-soft px-2.5 py-1.5 text-xs text-danger"
              >
                <AlertTriangle size={13} aria-hidden="true" />
                <span>{sendError}</span>
              </div>
            )}
            <div>
              <button
                type="button"
                disabled={isSending || draft.trim() === ""}
                onClick={() => {
                  void startThread();
                }}
                className="inline-flex items-center gap-1.5 rounded-md bg-accent px-3 py-1.5 text-xs font-semibold text-paper transition-colors hover:bg-accent-ink disabled:cursor-not-allowed disabled:opacity-50"
              >
                <Send size={13} aria-hidden="true" />
                {isSending ? "Sending…" : "Send to T3"}
              </button>
            </div>
          </div>

          {loadError && (
            <p role="alert" className="m-0 text-xs text-danger">
              {loadError}
            </p>
          )}

          {threads.length > 0 && (
            <ul aria-label="Project T3 threads" className="m-0 flex list-none flex-col gap-2 p-0">
              {threads.map((thread) => (
                <ProjectT3ThreadItem
                  key={thread.id}
                  project={project}
                  thread={thread}
                  onSettled={(threadId) => {
                    settledThreadIds.current.add(threadId);
                    setThreads((prev) => prev.filter((item) => item.id !== threadId));
                  }}
                />
              ))}
            </ul>
          )}
        </>
      )}
    </section>
  );
}
