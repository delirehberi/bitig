import { RESOURCE_TYPES, type ProjectResource, type ResourceType } from "@bitig/core";
import type { ResourceDraft } from "./resource-drafts";
import { ArrowDown, ArrowUp, BookOpen, Bug, GitBranch, Link2, PenTool, Plus, X, type LucideIcon } from "lucide-react";

const ICON_SIZE = 14;

const RESOURCE_TYPE_LABELS: Record<ResourceType, string> = {
  repository: "Repository",
  issue_tracker: "Issue tracker",
  design: "Design",
  documentation: "Documentation",
  other: "Other",
};

const RESOURCE_ICONS: Record<ResourceType, LucideIcon> = {
  repository: GitBranch,
  issue_tracker: Bug,
  design: PenTool,
  documentation: BookOpen,
  other: Link2,
};

/** Outbound links for a project card; renders nothing for a project without resources. */
export function ResourceLinks({ resources }: { readonly resources: readonly ProjectResource[] | undefined }) {
  if (!resources || resources.length === 0) return null;
  return (
    <ul aria-label="Links" className="m-0 mt-3 flex list-none flex-wrap gap-1.5 p-0">
      {resources.map((resource, index) => {
        const Icon = RESOURCE_ICONS[resource.type];
        return (
          // Resources have no identity beyond their position, which is also their order.
          <li key={index}>
            <a
              // Only http(s) URLs pass the core schema, so the href cannot run script.
              href={resource.url}
              target="_blank"
              rel="noopener noreferrer"
              title={`${RESOURCE_TYPE_LABELS[resource.type]}: ${resource.url}`}
              className="inline-flex max-w-48 items-center gap-1 rounded-pill border border-rule bg-paper-2 px-2 py-0.5 text-2xs font-medium text-ink-2 transition-colors hover:border-rule-strong hover:text-ink focus-visible:outline-focus"
            >
              <Icon size={12} aria-hidden="true" className="shrink-0" />
              <span className="truncate">{resource.label}</span>
            </a>
          </li>
        );
      })}
    </ul>
  );
}

interface ResourcesEditorProps {
  readonly items: readonly ResourceDraft[];
  readonly onChange: (next: ResourceDraft[]) => void;
  readonly disabled?: boolean;
}

const INPUT_CLASS =
  "min-w-0 rounded-md border border-rule bg-paper-2 px-2 py-1 text-sm text-ink placeholder:text-ink-3 focus-visible:outline-focus";
const BUTTON_CLASS =
  "rounded-md p-1 text-ink-3 transition-colors hover:bg-paper-3 hover:text-ink disabled:opacity-30 focus-visible:outline-focus";

interface ResourceRowActionsProps {
  readonly name: string;
  readonly isFirst: boolean;
  readonly isLast: boolean;
  readonly disabled: boolean;
  readonly onMoveUp: () => void;
  readonly onMoveDown: () => void;
  readonly onRemove: () => void;
}

function ResourceRowActions(props: ResourceRowActionsProps) {
  const { name, isFirst, isLast, disabled, onMoveUp, onMoveDown, onRemove } = props;
  return (
    <>
      <button
        type="button"
        aria-label={`Move up: ${name}`}
        disabled={disabled || isFirst}
        onClick={onMoveUp}
        className={BUTTON_CLASS}
      >
        <ArrowUp size={ICON_SIZE} aria-hidden="true" />
      </button>
      <button
        type="button"
        aria-label={`Move down: ${name}`}
        disabled={disabled || isLast}
        onClick={onMoveDown}
        className={BUTTON_CLASS}
      >
        <ArrowDown size={ICON_SIZE} aria-hidden="true" />
      </button>
      <button
        type="button"
        aria-label={`Remove: ${name}`}
        disabled={disabled}
        onClick={onRemove}
        className={`${BUTTON_CLASS} hover:bg-danger-soft hover:text-danger`}
      >
        <X size={ICON_SIZE} aria-hidden="true" />
      </button>
    </>
  );
}

interface ResourceDraftRowProps {
  readonly item: ResourceDraft;
  readonly index: number;
  readonly total: number;
  readonly disabled: boolean;
  readonly onUpdate: (patch: Partial<ResourceDraft>) => void;
  readonly onMove: (to: number) => void;
  readonly onRemove: () => void;
}

function ResourceTypeSelect({
  n,
  value,
  disabled,
  onChange,
}: {
  readonly n: string;
  readonly value: ResourceType;
  readonly disabled: boolean;
  readonly onChange: (next: ResourceType) => void;
}) {
  return (
    <select
      aria-label={`Link ${n} type`}
      value={value}
      disabled={disabled}
      onChange={(e) => {
        onChange(e.target.value as ResourceType);
      }}
      className={INPUT_CLASS}
    >
      {RESOURCE_TYPES.map((type) => (
        <option key={type} value={type}>
          {RESOURCE_TYPE_LABELS[type]}
        </option>
      ))}
    </select>
  );
}

function ResourceUrlInput({
  n,
  value,
  disabled,
  onChange,
}: {
  readonly n: string;
  readonly value: string;
  readonly disabled: boolean;
  readonly onChange: (url: string) => void;
}) {
  return (
    <input
      type="url"
      aria-label={`Link ${n} URL`}
      placeholder="https://"
      value={value}
      disabled={disabled}
      onChange={(e) => {
        onChange(e.target.value);
      }}
      className={INPUT_CLASS}
    />
  );
}

function ResourceDraftRow({ item, index, total, disabled, onUpdate, onMove, onRemove }: ResourceDraftRowProps) {
  const n = String(index + 1);
  const name = item.label.trim() || `link ${n}`;

  return (
    <li className="flex flex-col gap-1.5 rounded-md border border-rule p-2">
      <div className="flex items-center gap-2">
        <ResourceTypeSelect
          n={n}
          value={item.type}
          disabled={disabled}
          onChange={(type) => {
            onUpdate({ type });
          }}
        />
        <input
          type="text"
          aria-label={`Link ${n} label`}
          placeholder="Label (defaults to the site)"
          value={item.label}
          disabled={disabled}
          onChange={(e) => {
            onUpdate({ label: e.target.value });
          }}
          className={`${INPUT_CLASS} flex-1`}
        />
        <ResourceRowActions
          name={name}
          isFirst={index === 0}
          isLast={index === total - 1}
          disabled={disabled}
          onMoveUp={() => {
            onMove(index - 1);
          }}
          onMoveDown={() => {
            onMove(index + 1);
          }}
          onRemove={onRemove}
        />
      </div>
      <ResourceUrlInput
        n={n}
        value={item.url}
        disabled={disabled}
        onChange={(url) => {
          onUpdate({ url });
        }}
      />
    </li>
  );
}

/** Editor for the project form: add, edit, reorder and remove links. */
export function ResourcesEditor({ items, onChange, disabled = false }: ResourcesEditorProps) {
  function update(index: number, patch: Partial<ResourceDraft>) {
    onChange(items.map((item, i) => (i === index ? { ...item, ...patch } : item)));
  }

  function move(from: number, to: number) {
    const next = [...items];
    const [moved] = next.splice(from, 1);
    if (moved) next.splice(to, 0, moved);
    onChange(next);
  }

  return (
    <div className="flex flex-col gap-2">
      {items.length > 0 && (
        <ul className="m-0 flex list-none flex-col gap-2 p-0">
          {items.map((item, index) => (
            <ResourceDraftRow
              key={index}
              item={item}
              index={index}
              total={items.length}
              disabled={disabled}
              onUpdate={(patch) => {
                update(index, patch);
              }}
              onMove={(to) => {
                move(index, to);
              }}
              onRemove={() => {
                onChange(items.filter((_, i) => i !== index));
              }}
            />
          ))}
        </ul>
      )}
      <button
        type="button"
        disabled={disabled}
        onClick={() => {
          onChange([...items, { type: "other", label: "", url: "" }]);
        }}
        className="inline-flex items-center gap-1 self-start rounded-md border border-rule px-2 py-1 text-xs font-medium text-ink-2 transition-colors hover:bg-paper-2 hover:text-ink disabled:opacity-50"
      >
        <Plus size={ICON_SIZE} aria-hidden="true" />
        Add link
      </button>
    </div>
  );
}
