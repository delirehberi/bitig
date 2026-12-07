import { useState, type DragEvent } from "react";
import { modelLevelEntryKey, type ModelLevelStatus, type RunLevel, type RuntimeModel } from "@bitig/core";
import { ModelChip } from "./ModelChip";
import {
  cellEntries,
  placeModel,
  setModelStatus,
  unassignedModels,
  type ModelLevelDraft,
  type ModelRef,
} from "./model-level-draft";

interface ModelLevelTableProps {
  readonly draft: ModelLevelDraft;
  readonly levels: readonly RunLevel[];
  readonly catalog: readonly RuntimeModel[];
  readonly disabled: boolean;
  readonly onEdit: (change: (current: ModelLevelDraft) => ModelLevelDraft) => void;
}

interface DragHandlers {
  readonly onDragStart: (event: DragEvent<HTMLElement>) => void;
  readonly onDragEnd: () => void;
}

interface TableController {
  readonly dropTarget: string | null;
  readonly setDropTarget: React.Dispatch<React.SetStateAction<string | null>>;
  readonly labelOf: (ref: ModelRef) => string;
  readonly place: (ref: ModelRef, levelKey: string, index: number) => void;
  readonly setStatus: (ref: ModelRef, status: ModelLevelStatus) => void;
  readonly dragProps: (ref: ModelRef) => DragHandlers;
  readonly accepts: (provider: string) => boolean;
  readonly dropAt: (levelKey: string, provider: string, index: number) => (event: DragEvent<HTMLElement>) => void;
}

function useTableController(catalog: readonly RuntimeModel[], onEdit: ModelLevelTableProps["onEdit"]): TableController {
  const [dragged, setDragged] = useState<ModelRef | null>(null);
  const [dropTarget, setDropTarget] = useState<string | null>(null);

  const labelOf = (ref: ModelRef): string => {
    const model = catalog.find((item) => modelLevelEntryKey(item) === modelLevelEntryKey(ref));
    return model?.label ?? model?.displayName ?? ref.model;
  };
  const place = (ref: ModelRef, levelKey: string, index: number) => {
    onEdit((current) => placeModel(current, ref, { levelKey, index }));
  };
  const setStatus = (ref: ModelRef, status: ModelLevelStatus) => {
    onEdit((current) => setModelStatus(current, ref, status));
  };
  const dragProps = (ref: ModelRef): DragHandlers => ({
    onDragStart: (event) => {
      event.dataTransfer.effectAllowed = "move";
      event.dataTransfer.setData("text/plain", modelLevelEntryKey(ref));
      setDragged(ref);
    },
    onDragEnd: () => {
      setDragged(null);
      setDropTarget(null);
    },
  });
  const accepts = (provider: string): boolean => dragged?.providerInstanceId === provider;
  const dropAt = (levelKey: string, provider: string, index: number) => (event: DragEvent<HTMLElement>) => {
    if (!dragged || !accepts(provider)) return;
    event.preventDefault();
    event.stopPropagation();
    place(dragged, levelKey, index);
    setDragged(null);
    setDropTarget(null);
  };
  return { dropTarget, setDropTarget, labelOf, place, setStatus, dragProps, accepts, dropAt };
}

interface CellProps {
  readonly draft: ModelLevelDraft;
  readonly levelKey: string;
  readonly provider: string;
  readonly levels: readonly RunLevel[];
  readonly disabled: boolean;
  readonly ctrl: TableController;
}

function ModelLevelCell({ draft, levelKey, provider, levels, disabled, ctrl }: CellProps) {
  const cell = cellEntries(draft, levelKey, provider);
  const cellId = `${levelKey}\u0000${provider}`;
  return (
    <td
      data-testid={`model-level-cell-${levelKey}-${provider}`}
      onDragOver={(event) => {
        if (!ctrl.accepts(provider)) return;
        event.preventDefault();
        ctrl.setDropTarget(cellId);
      }}
      onDragLeave={() => {
        ctrl.setDropTarget((current) => (current === cellId ? null : current));
      }}
      onDrop={ctrl.dropAt(levelKey, provider, cell.length)}
      className={`min-w-40 border-b border-rule p-2 align-top ${ctrl.dropTarget === cellId ? "bg-accent-soft" : ""}`}
    >
      <ol className="m-0 flex list-none flex-col gap-1 p-0">
        {cell.map((entry, index) => (
          <ModelChip
            key={entry.key}
            modelRef={entry}
            label={ctrl.labelOf(entry)}
            status={entry.status}
            levelKey={entry.levelKey}
            inherited={entry.inherited}
            levels={levels}
            canMoveUp={index > 0}
            canMoveDown={index < cell.length - 1}
            disabled={disabled}
            onPlace={(nextLevel) => {
              ctrl.place(entry, nextLevel, Number.MAX_SAFE_INTEGER);
            }}
            onShift={(direction) => {
              ctrl.place(entry, entry.levelKey, index + direction);
            }}
            onStatus={(status) => {
              ctrl.setStatus(entry, status);
            }}
            onDropBefore={ctrl.dropAt(levelKey, provider, index)}
            {...ctrl.dragProps(entry)}
          />
        ))}
      </ol>
    </td>
  );
}

interface UnassignedListProps {
  readonly unassigned: readonly RuntimeModel[];
  readonly levels: readonly RunLevel[];
  readonly disabled: boolean;
  readonly ctrl: TableController;
}

function UnassignedModelsList({ unassigned, levels, disabled, ctrl }: UnassignedListProps) {
  return (
    <div className="mt-3">
      <h3 className="m-0 mb-1 text-2xs font-semibold text-ink-2">Not on a level yet</h3>
      <ol
        aria-label="Models not on a level"
        className="m-0 grid list-none grid-cols-[repeat(auto-fill,minmax(12rem,1fr))] gap-1 p-0"
      >
        {unassigned.map((model) => (
          <ModelChip
            key={modelLevelEntryKey(model)}
            modelRef={model}
            label={ctrl.labelOf(model)}
            levels={levels}
            disabled={disabled}
            onPlace={(levelKey) => {
              ctrl.place(model, levelKey, Number.MAX_SAFE_INTEGER);
            }}
            {...ctrl.dragProps(model)}
          />
        ))}
      </ol>
    </div>
  );
}

function ModelLevelHeaderRow({ draft }: { readonly draft: ModelLevelDraft }) {
  return (
    <thead>
      <tr>
        <th scope="col" className="w-32 border-b border-rule p-2 font-semibold text-ink-2">
          Level
        </th>
        {draft.providers.map((provider, index) => (
          <th key={provider} scope="col" className="border-b border-rule p-2 font-mono font-semibold text-ink-2">
            {provider}
            {draft.hostId && index >= draft.chainLength && (
              <span className="ml-1 font-sans font-normal text-ink-3">(not in failover)</span>
            )}
          </th>
        ))}
      </tr>
    </thead>
  );
}

/**
 * Models by level (rows) and provider (columns, in failover order). Within a cell the first model ranks
 * highest. Drag a model to another level or position in its provider's column, or use its buttons.
 */
export function ModelLevelTable({ draft, levels, catalog, disabled, onEdit }: ModelLevelTableProps) {
  const ctrl = useTableController(catalog, onEdit);
  const unassigned = unassignedModels(draft, catalog);

  return (
    <div className="overflow-x-auto">
      <table className="w-full border-collapse text-left text-xs">
        <ModelLevelHeaderRow draft={draft} />
        <tbody>
          {levels.map((level) => (
            <tr key={level.key} data-testid="model-level-row">
              <th
                scope="row"
                className="border-b border-rule p-2 align-top font-semibold text-ink"
                title={level.description}
              >
                {level.label}
              </th>
              {draft.providers.map((provider) => (
                <ModelLevelCell
                  key={provider}
                  draft={draft}
                  levelKey={level.key}
                  provider={provider}
                  levels={levels}
                  disabled={disabled}
                  ctrl={ctrl}
                />
              ))}
            </tr>
          ))}
        </tbody>
      </table>
      {unassigned.length > 0 && (
        <UnassignedModelsList unassigned={unassigned} levels={levels} disabled={disabled} ctrl={ctrl} />
      )}
    </div>
  );
}
