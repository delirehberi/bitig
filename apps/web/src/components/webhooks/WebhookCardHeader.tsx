import type { Project, Webhook, WebhookProvider } from "@bitig/core";
import { Edit2, FolderKanban, Power, RefreshCw, Trash2 } from "lucide-react";

const PROVIDER_LABELS: Record<WebhookProvider, string> = {
  sentry: "Sentry",
  jira: "Jira",
  github: "GitHub",
  generic: "Generic JSON",
};

const PROVIDER_COLORS: Record<WebhookProvider, string> = {
  sentry: "bg-danger-soft text-danger",
  jira: "bg-accent-soft text-accent-ink",
  github: "bg-paper-3 text-ink",
  generic: "bg-paper-3 text-ink-2",
};

const ICON_SIZE = 14;
const NEUTRAL_BUTTON_CLASS = "text-ink-3 hover:bg-paper-2 hover:text-ink";

function WebhookHeaderBadges({
  webhook,
  project,
  showProjectBadge,
  onSelectProject,
}: {
  readonly webhook: Webhook;
  readonly project: Project | undefined;
  readonly showProjectBadge: boolean;
  readonly onSelectProject: ((projectId: string) => void) | undefined;
}) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      <span
        className={`rounded-pill px-2.5 py-0.5 text-xs font-semibold uppercase tracking-wider ${PROVIDER_COLORS[webhook.provider]}`}
      >
        {PROVIDER_LABELS[webhook.provider]}
      </span>
      <span
        className={`rounded-pill px-2 py-0.5 text-2xs font-semibold uppercase tracking-wider ${webhook.enabled ? "bg-ok-soft text-ok" : "bg-paper-3 text-ink-3"}`}
      >
        {webhook.enabled ? "Enabled" : "Disabled"}
      </span>
      {showProjectBadge && project && (
        <button
          type="button"
          onClick={() => {
            onSelectProject?.(project.id);
          }}
          title="View project tasks"
          className="inline-flex items-center gap-1 rounded-md border border-rule bg-paper-2 px-2 py-0.5 text-2xs font-semibold text-ink-2 transition-colors hover:bg-paper-3 hover:text-ink focus-visible:outline-focus"
        >
          <FolderKanban size={11} />
          <span>{project.key ? `${project.key} · ${project.name}` : project.name}</span>
        </button>
      )}
    </div>
  );
}

function HeaderIconButton({
  title,
  ariaLabel,
  className = NEUTRAL_BUTTON_CLASS,
  onClick,
  children,
}: {
  readonly title: string;
  readonly ariaLabel: string;
  readonly className?: string;
  readonly onClick: () => void;
  readonly children: React.ReactNode;
}) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={title}
      aria-label={ariaLabel}
      className={`rounded-md p-1.5 transition-colors focus-visible:outline-focus ${className}`}
    >
      {children}
    </button>
  );
}

interface WebhookActionButtonsProps {
  readonly webhook: Webhook;
  readonly onToggleEnabled: (webhook: Webhook) => void;
  readonly onRegenerateToken: (webhook: Webhook) => void;
  readonly onEdit: (webhook: Webhook) => void;
  readonly onDelete: (webhook: Webhook) => void;
}

function WebhookActionButtons(props: WebhookActionButtonsProps) {
  const { webhook } = props;
  const toggleClass = webhook.enabled ? "text-ok hover:bg-paper-2" : NEUTRAL_BUTTON_CLASS;
  return (
    <div className="flex shrink-0 items-center gap-1">
      <HeaderIconButton
        title={webhook.enabled ? "Disable webhook" : "Enable webhook"}
        ariaLabel={webhook.enabled ? `Disable ${webhook.name}` : `Enable ${webhook.name}`}
        className={toggleClass}
        onClick={() => {
          props.onToggleEnabled(webhook);
        }}
      >
        <Power size={ICON_SIZE} />
      </HeaderIconButton>
      <HeaderIconButton
        title="Regenerate webhook token"
        ariaLabel={`Regenerate token for ${webhook.name}`}
        onClick={() => {
          props.onRegenerateToken(webhook);
        }}
      >
        <RefreshCw size={ICON_SIZE} />
      </HeaderIconButton>
      <HeaderIconButton
        title="Edit webhook"
        ariaLabel={`Edit ${webhook.name}`}
        onClick={() => {
          props.onEdit(webhook);
        }}
      >
        <Edit2 size={ICON_SIZE} />
      </HeaderIconButton>
      <HeaderIconButton
        title="Delete webhook"
        ariaLabel={`Delete ${webhook.name}`}
        className="text-ink-3 hover:bg-danger-soft hover:text-danger"
        onClick={() => {
          props.onDelete(webhook);
        }}
      >
        <Trash2 size={ICON_SIZE} />
      </HeaderIconButton>
    </div>
  );
}

export function WebhookCardHeader(
  props: WebhookActionButtonsProps & {
    readonly project: Project | undefined;
    readonly showProjectBadge: boolean;
    readonly onSelectProject: ((projectId: string) => void) | undefined;
  },
) {
  return (
    <div className="flex items-start justify-between gap-2">
      <WebhookHeaderBadges
        webhook={props.webhook}
        project={props.project}
        showProjectBadge={props.showProjectBadge}
        onSelectProject={props.onSelectProject}
      />
      <WebhookActionButtons
        webhook={props.webhook}
        onToggleEnabled={props.onToggleEnabled}
        onRegenerateToken={props.onRegenerateToken}
        onEdit={props.onEdit}
        onDelete={props.onDelete}
      />
    </div>
  );
}
