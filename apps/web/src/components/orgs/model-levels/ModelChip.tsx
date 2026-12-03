import type { DragEvent } from "react";
import { ArrowDown, ArrowUp, Check, RotateCcw, X } from "lucide-react";
import type { ModelLevelStatus, RunLevel } from "@bitig/core";
import type { ModelRef } from "./model-level-draft";

export interface ModelChipProps {
  readonly modelRef: ModelRef;
  readonly label: string;
  /** `undefined` for a catalog model that is not on any level yet. */
  readonly status?: ModelLevelStatus | undefined;
  readonly levelKey?: string | undefined;
  readonly inherited?: boolean | undefined;
  readonly levels: readonly RunLevel[];
  readonly canMoveUp?: boolean | undefined;
  readonly canMoveDown?: boolean | undefined;
  readonly disabled: boolean;
  readonly onPlace: (levelKey: string) => void;
  readonly onShift?: ((direction: -1 | 1) => void) | undefined;
  readonly onStatus?: ((status: ModelLevelStatus) => void) | undefined;
  readonly onDragStart: (event: DragEvent<HTMLElement>) => void;
  readonly onDragEnd: () => void;
  readonly onDropBefore?: ((event: DragEvent<HTMLElement>) => void) | undefined;
}

const STATUS_STYLE: Readonly<Record<ModelLevelStatus | "unassigned", string>> = {
  confirmed: "border-rule bg-paper",
  suggested: "border-dashed border-accent/50 bg-accent-soft",
  rejected: "border-rule bg-paper-2 opacity-60",
  unassigned: "border-dashed border-rule bg-paper",
};

const ICON_BUTTON = "rounded p-0.5 text-ink-3 hover:bg-paper-3 hover:text-ink disabled:opacity-40";

/** One model in the grid: drag it to another level or position, or use the buttons and level picker. */
export function ModelChip(props: ModelChipProps) {
  const { modelRef, label, status, levelKey, levels, disabled } = props;
  const name = `${label} (${modelRef.providerInstanceId})`;
  return (
    <li
      data-testid="model-chip"
      draggable={!disabled}
      onDragStart={props.onDragStart}
      onDragEnd={props.onDragEnd}
      onDragOver={(event) => {
        if (props.onDropBefore) event.preventDefault();
      }}
      onDrop={props.onDropBefore}
      className={`flex flex-col gap-1 rounded-md border px-2 py-1 text-2xs ${STATUS_STYLE[status ?? "unassigned"]}`}
    >
      <div className="flex items-center gap-1">
        <span className={`min-w-0 flex-1 truncate font-mono text-ink ${status === "rejected" ? "line-through" : ""}`} title={modelRef.model}>
          {label}
        </span>
        {status === "suggested" && <span className="text-accent-ink">Suggested</span>}
        {status === "rejected" && <span className="text-ink-3">Rejected</span>}
        {props.inherited && <span className="text-ink-3" title="Org-wide default; editing it here overrides it on this host">Default</span>}
      </div>
      <div className="flex items-center gap-1">
        <select
          aria-label={`Level for ${name}`}
          value={levelKey ?? ""}
          disabled={disabled}
          onChange={(event) => {
            if (event.target.value) props.onPlace(event.target.value);
          }}
          className="min-w-0 flex-1 rounded border border-rule bg-paper px-1 py-0.5 text-2xs text-ink-2"
        >
          {!levelKey && <option value="">Place on…</option>}
          {levels.map((level) => (
            <option key={level.key} value={level.key}>
              {level.label}
            </option>
          ))}
        </select>
        {props.onShift && (
          <>
            <button type="button" aria-label={`Rank ${name} higher`} disabled={disabled || !props.canMoveUp} onClick={() => {
              props.onShift?.(-1);
            }} className={ICON_BUTTON}>
              <ArrowUp size={12} />
            </button>
            <button type="button" aria-label={`Rank ${name} lower`} disabled={disabled || !props.canMoveDown} onClick={() => {
              props.onShift?.(1);
            }} className={ICON_BUTTON}>
              <ArrowDown size={12} />
            </button>
          </>
        )}
        {props.onStatus && status === "suggested" && (
          <button type="button" aria-label={`Confirm ${name}`} disabled={disabled} onClick={() => {
              props.onStatus?.("confirmed");
            }} className={ICON_BUTTON}>
            <Check size={12} />
          </button>
        )}
        {props.onStatus && status !== "rejected" && (
          <button type="button" aria-label={`Reject ${name}`} disabled={disabled} onClick={() => {
              props.onStatus?.("rejected");
            }} className={ICON_BUTTON}>
            <X size={12} />
          </button>
        )}
        {props.onStatus && status === "rejected" && (
          <button type="button" aria-label={`Restore ${name}`} disabled={disabled} onClick={() => {
              props.onStatus?.("suggested");
            }} className={ICON_BUTTON}>
            <RotateCcw size={12} />
          </button>
        )}
      </div>
    </li>
  );
}
