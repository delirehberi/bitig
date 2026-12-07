import { useEffect, useEffectEvent, useRef, useState, type Dispatch, type SetStateAction } from "react";
import type { T3ModelCapability } from "@bitig/core";
import { fetchT3Capabilities } from "../../services/t3";
import {
  confirmWorkQueue,
  planWorkQueue,
  WorkQueueApiError,
  type ConfirmWorkQueueInput,
  type PlanWorkQueueInput,
  type WorkQueueConfirmResult,
  type WorkQueuePlanView,
} from "../../services/work-queue";
import {
  addCodes,
  approvableRows,
  buildOverrides,
  queuedCodes,
  replaceCode,
  replacePromptKey,
  type RowOverrideDraft,
} from "./work-queue-model";

const PLAN_FAILURE = "Could not plan the work queue";
const CONFIRM_FAILURE = "Could not queue the tasks";
const NO_CODES_MESSAGE = "Couldn't find any task codes. Try codes like BIT-92 or a range like BIT-92 to BIT-102.";

type Busy = "idle" | "planning" | "confirming";

function errorMessage(error: unknown, fallback: string): string {
  return error instanceof Error && error.message ? error.message : fallback;
}

function isAbort(error: unknown): boolean {
  return error instanceof DOMException && error.name === "AbortError";
}

function confirmedSummary(result: WorkQueueConfirmResult): string {
  const count = result.queue.entries.length;
  const parts = [`Queued ${String(count)} ${count === 1 ? "task" : "tasks"}.`];
  if (result.approved.length > 0) parts.push(`Approved ${result.approved.join(", ")}.`);
  const umbrellas = result.umbrellas.flatMap((umbrella) => (umbrella.code ? [umbrella.code] : []));
  if (umbrellas.length > 0) parts.push(`Queue umbrellas: ${umbrellas.join(", ")}.`);
  return parts.join(" ");
}

function buildConfirmInput(
  prompt: string,
  plan: WorkQueuePlanView,
  approvals: ReadonlySet<string>,
  drafts: ReadonlyMap<string, RowOverrideDraft>,
): ConfirmWorkQueueInput {
  const codes = plan.parse.items.map((item) => item.code);
  const queued = queuedCodes(plan, approvals);
  return {
    prompt: prompt.trim() || codes.join(", "),
    items: codes,
    approvals: approvableRows(plan)
      .filter((row) => approvals.has(row.code))
      .map((row) => row.code),
    overrides: buildOverrides(drafts, queued),
  };
}

function usePlanCapabilities(plan: WorkQueuePlanView | null): readonly T3ModelCapability[] {
  const [capabilities, setCapabilities] = useState<readonly T3ModelCapability[]>([]);
  const capabilitiesRequest = useRef<AbortController | null>(null);

  useEffect(() => {
    return () => {
      capabilitiesRequest.current?.abort();
    };
  }, []);

  useEffect(() => {
    if (!plan || capabilitiesRequest.current) return;
    const controller = new AbortController();
    capabilitiesRequest.current = controller;
    fetchT3Capabilities(controller.signal)
      .then((caps) => {
        if (!controller.signal.aborted) setCapabilities(caps);
      })
      .catch((err: unknown) => {
        if (!controller.signal.aborted) console.warn("Could not load T3 models for the work queue preview", err);
      });
  }, [plan]);

  return capabilities;
}

function useInitialCodesHandoff(
  isConnected: boolean,
  initialCodes: readonly string[] | undefined,
  onPlanCodes: (codes: readonly string[]) => void,
) {
  const handedOff = useRef(false);
  const planHandedOffCodes = useEffectEvent((codes: readonly string[]) => {
    onPlanCodes(codes);
  });

  useEffect(() => {
    if (handedOff.current || !isConnected || !initialCodes || initialCodes.length === 0) return;
    handedOff.current = true;
    planHandedOffCodes(initialCodes);
  }, [isConnected, initialCodes]);
}

function useAbortableSignal() {
  const requestRef = useRef<AbortController | null>(null);
  useEffect(() => {
    return () => {
      requestRef.current?.abort();
    };
  }, []);
  return {
    abort: () => {
      requestRef.current?.abort();
    },
    start: (): AbortSignal => {
      requestRef.current?.abort();
      const controller = new AbortController();
      requestRef.current = controller;
      return controller.signal;
    },
  };
}

function useWorkQueuePlanSelection() {
  const [approvals, setApprovals] = useState<ReadonlySet<string>>(new Set());
  const [drafts, setDrafts] = useState<ReadonlyMap<string, RowOverrideDraft>>(new Map());

  function resetSelections() {
    setApprovals(new Set());
    setDrafts(new Map());
  }

  function pruneToPlan(next: WorkQueuePlanView) {
    const planned = new Set(next.rows.map((row) => row.code));
    setApprovals((prev) => new Set([...prev].filter((code) => planned.has(code))));
    setDrafts((prev) => new Map([...prev].filter(([code]) => planned.has(code))));
  }

  return { approvals, setApprovals, drafts, setDrafts, resetSelections, pruneToPlan };
}

function useWorkQueueRequests() {
  const [plan, setPlan] = useState<WorkQueuePlanView | null>(null);
  const [busy, setBusy] = useState<Busy>("idle");
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const selection = useWorkQueuePlanSelection();
  const req = useAbortableSignal();

  function clearPlanState() {
    req.abort();
    setPlan(null);
    selection.resetSelections();
  }

  async function runPlan(input: PlanWorkQueueInput) {
    const signal = req.start();
    setBusy("planning");
    setError(null);
    setNotice(null);
    try {
      const next = await planWorkQueue(input, signal);
      if (signal.aborted) return;
      setPlan(next);
      selection.pruneToPlan(next);
      if (next.rows.length === 0 && next.parse.unknownKeys.length === 0) setError(NO_CODES_MESSAGE);
    } catch (err: unknown) {
      if (!signal.aborted && !isAbort(err)) setError(errorMessage(err, PLAN_FAILURE));
    } finally {
      if (!signal.aborted) setBusy("idle");
    }
  }

  return {
    plan,
    setPlan,
    busy,
    setBusy,
    error,
    setError,
    notice,
    setNotice,
    ...selection,
    startRequest: req.start,
    clearPlanState,
    runPlan,
  };
}

function createDraftAndApprovalHandlers(
  plan: WorkQueuePlanView | null,
  setApprovals: Dispatch<SetStateAction<ReadonlySet<string>>>,
  setDrafts: Dispatch<SetStateAction<ReadonlyMap<string, RowOverrideDraft>>>,
) {
  return {
    toggleApproval: (code: string, approved: boolean) => {
      setApprovals((prev) => {
        const next = new Set(prev);
        if (approved) next.add(code);
        else next.delete(code);
        return next;
      });
    },
    toggleApproveAll: (approved: boolean) => {
      const codes = plan ? approvableRows(plan).map((row) => row.code) : [];
      setApprovals(approved ? new Set(codes) : new Set());
    },
    changeDraft: (code: string, draft: RowOverrideDraft) => {
      setDrafts((prev) => {
        const next = new Map(prev);
        if (Object.keys(draft).length === 0) next.delete(code);
        else next.set(code, draft);
        return next;
      });
    },
  };
}

function useConfirmHandler(options: {
  readonly prompt: string;
  readonly setPrompt: (value: string) => void;
  readonly state: ReturnType<typeof useWorkQueueRequests>;
  readonly onQueued: (() => void) | undefined;
}) {
  const { prompt, setPrompt, state, onQueued } = options;
  return async () => {
    if (!state.plan) return;
    const input = buildConfirmInput(prompt, state.plan, state.approvals, state.drafts);
    const signal = state.startRequest();
    state.setBusy("confirming");
    state.setError(null);
    try {
      const result = await confirmWorkQueue(input, signal);
      if (signal.aborted) return;
      state.setNotice(confirmedSummary(result));
      onQueued?.();
      setPrompt("");
      state.clearPlanState();
    } catch (err: unknown) {
      if (signal.aborted || isAbort(err)) return;
      if (err instanceof WorkQueueApiError && err.plan) state.setPlan(err.plan);
      state.setError(errorMessage(err, CONFIRM_FAILURE));
    } finally {
      if (!signal.aborted) state.setBusy("idle");
    }
  };
}

interface WorkQueuePromptControllerOptions {
  readonly isConnected: boolean;
  readonly initialCodes: readonly string[] | undefined;
  readonly onQueued: (() => void) | undefined;
}

export function useWorkQueuePromptController(options: WorkQueuePromptControllerOptions) {
  const [prompt, setPrompt] = useState("");
  const state = useWorkQueueRequests();
  const capabilities = usePlanCapabilities(state.plan);
  const confirm = useConfirmHandler({ prompt, setPrompt, state, onQueued: options.onQueued });

  function planCodes(codes: readonly string[]) {
    if (codes.length === 0) state.clearPlanState();
    else void state.runPlan({ prompt: prompt.trim() || codes.join(", "), items: codes });
  }

  useInitialCodesHandoff(options.isConnected, options.initialCodes, planCodes);
  const currentCodes = (): string[] => (state.plan ? state.plan.parse.items.map((item) => item.code) : []);

  return {
    prompt,
    setPrompt,
    plan: state.plan,
    busy: state.busy,
    error: state.error,
    notice: state.notice,
    approvals: state.approvals,
    drafts: state.drafts,
    capabilities,
    planPrompt: (text: string) => {
      if (text.trim().length > 0 && state.busy === "idle") void state.runPlan({ prompt: text.trim() });
    },
    removeCode: (code: string) => {
      planCodes(currentCodes().filter((candidate) => candidate !== code));
    },
    pickSuggestion: (unknownKey: string, suggestion: string) => {
      const next = replacePromptKey(prompt, unknownKey, suggestion);
      setPrompt(next);
      if (next.trim().length > 0) void state.runPlan({ prompt: next.trim() });
    },
    replaceRowCode: (from: string, to: string) => {
      planCodes(replaceCode(currentCodes(), from, to));
    },
    addRowCodes: (codes: readonly string[]) => {
      planCodes(addCodes(currentCodes(), codes));
    },
    ...createDraftAndApprovalHandlers(state.plan, state.setApprovals, state.setDrafts),
    confirm: () => {
      void confirm();
    },
  };
}
