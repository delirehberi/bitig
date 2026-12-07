import type { T3HostKind } from "@bitig/core";
import type { ConnectHostFormState } from "./useConnectHostForm";

const LABEL_CLASS = "text-xs font-semibold text-ink-2";

function UrlAndLabelFields({ form }: { readonly form: ConnectHostFormState }) {
  return (
    <>
      <div className="flex flex-col gap-1 sm:col-span-2">
        <label htmlFor="t3-mcp-url-input" className={LABEL_CLASS}>
          T3 MCP Endpoint URL
        </label>
        <input
          id="t3-mcp-url-input"
          type="url"
          required
          placeholder="https://t3.example.com/mcp"
          value={form.mcpUrl}
          onChange={(e) => {
            form.setMcpUrl(e.target.value);
          }}
          className="w-full rounded-md border border-rule bg-paper px-3 py-2 font-mono text-sm text-ink focus-visible:outline-focus"
        />
      </div>

      <div className="flex flex-col gap-1">
        <label htmlFor="t3-host-label-input" className={LABEL_CLASS}>
          Host label <span className="font-normal text-ink-3">(optional)</span>
        </label>
        <input
          id="t3-host-label-input"
          type="text"
          placeholder="Laptop or Build server"
          value={form.label}
          onChange={(e) => {
            form.setLabel(e.target.value);
          }}
          className="w-full rounded-md border border-rule bg-paper px-3 py-2 text-sm text-ink focus-visible:outline-focus"
        />
      </div>
    </>
  );
}

function KindAndRootFields({ form }: { readonly form: ConnectHostFormState }) {
  const { draft } = form;
  return (
    <>
      <div className="flex flex-col gap-1">
        <label htmlFor="t3-host-kind-select" className={LABEL_CLASS}>
          Host kind
        </label>
        <select
          id="t3-host-kind-select"
          value={draft.kind}
          onChange={(e) => {
            draft.changeKind(e.target.value as T3HostKind);
          }}
          className="w-full rounded-md border border-rule bg-paper px-3 py-2 text-sm text-ink focus-visible:outline-focus"
        >
          <option value="user">User host (~/www)</option>
          <option value="container">Container (/var/www)</option>
        </select>
      </div>

      <div className="flex flex-col gap-1 sm:col-span-2">
        <label htmlFor="t3-host-projects-root-input" className={LABEL_CLASS}>
          Projects root on host
        </label>
        <input
          id="t3-host-projects-root-input"
          type="text"
          required
          placeholder="~/www"
          value={draft.projectsRoot}
          onChange={(e) => {
            draft.changeProjectsRoot(e.target.value);
          }}
          className="w-full rounded-md border border-rule bg-paper px-3 py-2 font-mono text-sm text-ink focus-visible:outline-focus"
        />
        <span className="text-2xs text-ink-3">
          Default parent folder suggested when creating host-bound projects (
          <code className="font-mono">&lt;projects root&gt;/&lt;project-slug&gt;</code>).
        </span>
      </div>
    </>
  );
}

export function ConnectHostFields({ form }: { readonly form: ConnectHostFormState }) {
  return (
    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
      <UrlAndLabelFields form={form} />
      <KindAndRootFields form={form} />
    </div>
  );
}
