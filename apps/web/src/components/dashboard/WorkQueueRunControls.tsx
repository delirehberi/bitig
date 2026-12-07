import type { RunLevel, T3ModelCapability, T3ModelSelection } from "@bitig/core";
import type { WorkQueuePlanRow } from "../../services/work-queue";
import { T3ModelPicker } from "../tasks/T3ModelPicker";
import { levelLabel } from "../tasks/run-profile-labels";
import { effortValues, findCapability, type RowOverrideDraft } from "./work-queue-model";

const KEEP_VALUE = "";
const SOURCE_TEXT = { manual: "set by you", agent: "set by agent", router: "set by router" } as const;
const SELECT_CLASS =
  "rounded-md border border-rule bg-paper px-2 py-1 text-xs text-ink disabled:opacity-50 focus-visible:outline-focus";

function withoutField(draft: RowOverrideDraft | undefined, field: keyof RowOverrideDraft): RowOverrideDraft {
  const { level, effort, selection } = draft ?? {};
  return {
    ...(level !== undefined && field !== "level" ? { level } : {}),
    ...(effort !== undefined && field !== "effort" ? { effort } : {}),
    ...(selection !== undefined && field !== "selection" ? { selection } : {}),
  };
}

type PlanRowRun = NonNullable<WorkQueuePlanRow["run"]>;

function resolveEffectiveTarget(run: PlanRowRun, levels: readonly RunLevel[], draftLevel: string | undefined) {
  if (draftLevel === undefined) {
    return { provider: run.providerInstanceId, model: run.model };
  }
  const selection = levels.find((candidate) => candidate.key === draftLevel)?.selection;
  return { provider: selection?.providerInstanceId, model: selection?.model };
}

function resolveEffortValue(run: PlanRowRun, draft: RowOverrideDraft | undefined): string {
  if (draft?.effort !== undefined) return draft.effort;
  if (draft?.level !== undefined) return KEEP_VALUE;
  return run.effort ?? KEEP_VALUE;
}

function resolveSourceText(run: PlanRowRun): string {
  if (run.source === "default") return run.note ?? "default";
  return SOURCE_TEXT[run.source];
}

interface LevelControlProps {
  readonly code: string;
  readonly level: string;
  readonly runLevel: string | null;
  readonly levels: readonly RunLevel[];
  readonly busy: boolean;
  readonly onSelectLevel: (level: string) => void;
}

function LevelControl({ code, level, runLevel, levels, busy, onSelectLevel }: LevelControlProps) {
  if (levels.length === 0) {
    return runLevel ? <span className="font-semibold text-ink">{levelLabel(levels, runLevel)}</span> : null;
  }
  return (
    <>
      <label htmlFor={`wq-level-${code}`} className="sr-only">
        Level for {code}
      </label>
      <select
        id={`wq-level-${code}`}
        value={level}
        disabled={busy}
        onChange={(e) => {
          onSelectLevel(e.target.value);
        }}
        className={SELECT_CLASS}
      >
        {level === KEEP_VALUE && <option value={KEEP_VALUE}>No level</option>}
        {levels.map((option) => (
          <option key={option.key} value={option.key}>
            {option.label}
          </option>
        ))}
      </select>
    </>
  );
}

interface EffortControlProps {
  readonly code: string;
  readonly effort: string;
  readonly efforts: readonly string[];
  readonly busy: boolean;
  readonly onSelectEffort: (effort: string) => void;
}

function EffortControl({ code, effort, efforts, busy, onSelectEffort }: EffortControlProps) {
  return (
    <>
      <label htmlFor={`wq-effort-${code}`} className="sr-only">
        Effort for {code}
      </label>
      <select
        id={`wq-effort-${code}`}
        value={effort}
        disabled={busy}
        onChange={(e) => {
          onSelectEffort(e.target.value);
        }}
        className={SELECT_CLASS}
      >
        <option value={KEEP_VALUE}>Level effort</option>
        {efforts.map((value) => (
          <option key={value} value={value}>
            effort: {value}
          </option>
        ))}
      </select>
    </>
  );
}

interface ModelControlProps {
  readonly code: string;
  readonly modelText: string;
  readonly capabilities: readonly T3ModelCapability[];
  readonly selection: T3ModelSelection | null;
  readonly busy: boolean;
  readonly onSelectModel: (selection: T3ModelSelection | null) => void;
}

function ModelControl({ code, modelText, capabilities, selection, busy, onSelectModel }: ModelControlProps) {
  if (capabilities.length === 0) return <span>{modelText}</span>;
  return (
    <T3ModelPicker
      idSuffix={`wq-${code}`}
      label={`Model for ${code}`}
      keepLabel={`Level model (${modelText})`}
      capabilities={capabilities}
      value={selection}
      disabled={busy}
      onChange={onSelectModel}
    />
  );
}

interface WorkQueueRunControlsProps {
  readonly row: WorkQueuePlanRow;
  readonly levels: readonly RunLevel[];
  readonly capabilities: readonly T3ModelCapability[];
  readonly draft: RowOverrideDraft | undefined;
  readonly busy: boolean;
  readonly onChange: (draft: RowOverrideDraft) => void;
}

export function WorkQueueRunControls({ row, levels, capabilities, draft, busy, onChange }: WorkQueueRunControlsProps) {
  const run = row.run;
  if (!run) return null;

  const draftLevel = draft?.level;
  const draftSelection = draft?.selection ?? null;
  const level = draftLevel ?? run.level ?? KEEP_VALUE;
  const target = resolveEffectiveTarget(run, levels, draftLevel);
  const efforts = effortValues(findCapability(capabilities, target.provider, target.model));
  const modelText = target.model ?? "T3 default model";

  return (
    <div className="flex flex-wrap items-center gap-2 text-xs text-ink-2">
      <LevelControl
        code={row.code}
        level={level}
        runLevel={run.level}
        levels={levels}
        busy={busy}
        onSelectLevel={(nextLevel) => {
          onChange({ level: nextLevel });
        }}
      />
      <ModelControl
        code={row.code}
        modelText={modelText}
        capabilities={capabilities}
        selection={draftSelection}
        busy={busy}
        onSelectModel={(selection) => {
          const rest = withoutField(draft, "selection");
          onChange(selection ? { ...rest, selection } : rest);
        }}
      />
      {draftSelection === null && efforts.length > 0 && (
        <EffortControl
          code={row.code}
          effort={resolveEffortValue(run, draft)}
          efforts={efforts}
          busy={busy}
          onSelectEffort={(nextEffort) => {
            const rest = withoutField(draft, "effort");
            onChange(nextEffort === KEEP_VALUE ? rest : { ...rest, effort: nextEffort });
          }}
        />
      )}
      <span className="text-2xs text-ink-3">{resolveSourceText(run)}</span>
    </div>
  );
}
