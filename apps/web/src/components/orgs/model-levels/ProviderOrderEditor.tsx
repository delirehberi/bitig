import { ArrowLeft, ArrowRight, Minus, Plus } from "lucide-react";
import { moveProvider, toggleProviderInChain, type ModelLevelDraft } from "./model-level-draft";

interface ProviderOrderEditorProps {
  readonly draft: ModelLevelDraft;
  readonly disabled: boolean;
  readonly onEdit: (change: (current: ModelLevelDraft) => ModelLevelDraft) => void;
}

const ICON_BUTTON = "rounded p-0.5 text-ink-3 hover:bg-paper-3 hover:text-ink disabled:opacity-40";

function ChainIconButton({
  ariaLabel,
  disabled,
  onClick,
  children,
}: {
  readonly ariaLabel: string;
  readonly disabled: boolean;
  readonly onClick: () => void;
  readonly children: React.ReactNode;
}) {
  return (
    <button type="button" aria-label={ariaLabel} disabled={disabled} onClick={onClick} className={ICON_BUTTON}>
      {children}
    </button>
  );
}

function ChainProviderItem({
  provider,
  index,
  chainLength,
  disabled,
  onEdit,
}: {
  readonly provider: string;
  readonly index: number;
  readonly chainLength: number;
  readonly disabled: boolean;
  readonly onEdit: ProviderOrderEditorProps["onEdit"];
}) {
  return (
    <li className="flex items-center gap-0.5 rounded-md border border-rule bg-paper-2 px-1.5 py-0.5">
      <span className="font-mono text-ink">
        {String(index + 1)}. {provider}
      </span>
      <ChainIconButton
        ariaLabel={`Move ${provider} earlier`}
        disabled={disabled || index === 0}
        onClick={() => {
          onEdit((current) => moveProvider(current, provider, -1));
        }}
      >
        <ArrowLeft size={12} />
      </ChainIconButton>
      <ChainIconButton
        ariaLabel={`Move ${provider} later`}
        disabled={disabled || index === chainLength - 1}
        onClick={() => {
          onEdit((current) => moveProvider(current, provider, 1));
        }}
      >
        <ArrowRight size={12} />
      </ChainIconButton>
      <ChainIconButton
        ariaLabel={`Remove ${provider} from failover`}
        disabled={disabled}
        onClick={() => {
          onEdit((current) => toggleProviderInChain(current, provider));
        }}
      >
        <Minus size={12} />
      </ChainIconButton>
    </li>
  );
}

/** The host's failover chain: a stopped run continues on the next provider in this order. */
export function ProviderOrderEditor({ draft, disabled, onEdit }: ProviderOrderEditorProps) {
  const chain = draft.providers.slice(0, draft.chainLength);
  const others = draft.providers.slice(draft.chainLength);
  return (
    <div role="group" aria-label="Provider order" className="mb-3 flex flex-wrap items-center gap-2 text-xs">
      <span className="font-semibold text-ink-2">Failover order:</span>
      {chain.length === 0 && <span className="text-ink-3">No provider</span>}
      <ol className="m-0 flex list-none flex-wrap items-center gap-1 p-0">
        {chain.map((provider, index) => (
          <ChainProviderItem
            key={provider}
            provider={provider}
            index={index}
            chainLength={chain.length}
            disabled={disabled}
            onEdit={onEdit}
          />
        ))}
      </ol>
      {others.map((provider) => (
        <button
          key={provider}
          type="button"
          aria-label={`Add ${provider} to failover`}
          disabled={disabled}
          onClick={() => {
            onEdit((current) => toggleProviderInChain(current, provider));
          }}
          className="inline-flex items-center gap-0.5 rounded-md border border-dashed border-rule px-1.5 py-0.5 font-mono text-ink-3 hover:text-ink disabled:opacity-40"
        >
          <Plus size={12} aria-hidden="true" />
          {provider}
        </button>
      ))}
    </div>
  );
}
