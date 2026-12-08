import { Clock, ShieldCheck, Waypoints, type LucideIcon } from "lucide-react";
import { hrefFor } from "../routing/router";

const REPO_URL = "https://github.com/delirehberi/bitig";
const DOCS_URL = hrefFor({ name: "docs" });
export const SELF_HOSTING_DOCS_HREF = hrefFor({ name: "docs", slug: "tutorials/self-host-on-cloudflare" });
export const APP_HREF = hrefFor({ name: "overview" });
export const REGISTER_HREF = hrefFor({ name: "register" });
export const SETTINGS_HREF = hrefFor({ name: "settings" });
export const FREE_MCP_REQUESTS = 100;

export const CONTAINER = "mx-auto w-full max-w-[1120px] px-5 md:px-8";
export const CARD = "flex flex-col gap-3.5 rounded-lg border border-rule p-7";

export const NAV_LINKS = [
  { label: "How it works", href: "#how-it-works" },
  { label: "Hosting", href: "#hosting" },
  { label: "Pricing", href: "#pricing" },
  { label: "Roadmap", href: "#roadmap" },
  { label: "Docs", href: DOCS_URL },
  { label: "GitHub", href: REPO_URL },
] as const;

export const MOCK_TASKS = [
  { title: "Refactor storage contract tests", owner: "claude-code", state: "in_progress" },
  { title: "Fix CSRF check on /api/tasks", owner: "cursor", state: "todo" },
  { title: "Verify Nostr sign-in", owner: "codex", state: "todo" },
  { title: "Review landing page copy", owner: "you", state: "todo" },
  { title: "Ship D1 migration 0004", owner: "claude-code", state: "done" },
] as const;

export const TOOLS = ["Claude Code", "Cursor", "Codex", "ChatGPT", "Gemini CLI", "Your notes"] as const;

export const PAINS: readonly { icon: LucideIcon; title: string; body: string }[] = [
  {
    icon: Waypoints,
    title: "Scattered",
    body: "Each tool tracks work in its own chat, file or memory. There's no single list to check.",
  },
  {
    icon: Clock,
    title: "Forgotten",
    body: "Context windows end and sessions close. Half-finished work disappears with them.",
  },
  {
    icon: ShieldCheck,
    title: "Unaccountable",
    body: "You can't tell which agent did what, what's done, or what's still waiting on you.",
  },
];

export const MCP_TOOLS = ["add_task", "update_task", "complete_task", "list_tasks"] as const;

export const MCP_CONFIG = `{
  "bitig": {
    "command": "bitig",
    "args": ["mcp"]
  }
}`;

export const STATS = [
  { label: "Open", value: "12", tone: "text-accent-ink" },
  { label: "In progress", value: "4", tone: "text-ink" },
  { label: "Done this week", value: "27", tone: "text-ok" },
] as const;

export const BACKENDS = [
  { name: "Markdown files", detail: "Plain .md on disk, local CLI and STDIO MCP" },
  { name: "Cloudflare D1", detail: "Deploy the Worker to your own account" },
  { name: "Nostr identity", detail: "Anyone can register or sign in with Nostr. Only admin access is allowlisted." },
] as const;

interface Plan {
  readonly name: string;
  readonly price: string;
  readonly note: string;
  readonly badge?: string;
  readonly description: string;
  readonly features: readonly string[];
  readonly cta: {
    readonly label: string;
    readonly href: string;
    readonly external: boolean;
    readonly location: string;
    readonly destination: string;
  };
  readonly featured: boolean;
}

export const CLOUD_HOST_FEATURES = [
  "Isolated execution environment per project",
  "Clone your Git repository directly into the cloud host",
  "Configure ACP & T3 Code agents with your own credentials (BYOK)",
] as const;

export const PLANS: readonly Plan[] = [
  {
    name: "Free",
    price: "$0",
    note: "Managed",
    badge: "Most popular",
    description: "Everything you need to try Bitig with your agents.",
    features: [`${String(FREE_MCP_REQUESTS)} MCP requests a month`, "Unlimited projects and tasks", "Web dashboard"],
    cta: { label: "Start free", href: APP_HREF, external: false, location: "pricing_free", destination: "app" },
    featured: true,
  },
  {
    name: "T3 Cloud Hosts",
    price: "Cloud",
    note: "T3 Code Cloud",
    description: "Connect multiple T3 Code hosts to run agents against your repositories.",
    features: CLOUD_HOST_FEATURES,
    cta: {
      label: "Connect in Settings",
      href: SETTINGS_HREF,
      external: false,
      location: "pricing_cloud",
      destination: "settings",
    },
    featured: false,
  },
  {
    name: "Self-hosted",
    price: "$0",
    note: "Forever",
    description: "Run Bitig on your own machine or Cloudflare account.",
    features: ["Unlimited MCP requests", "Markdown and D1 storage", "Open source"],
    cta: {
      label: "View on GitHub",
      href: REPO_URL,
      external: true,
      location: "pricing_self_hosted",
      destination: "github",
    },
    featured: false,
  },
];

export const FOOTER_LINKS = [
  { label: "Roadmap", href: "#roadmap" },
  { label: "Docs", href: DOCS_URL },
  { label: "GitHub", href: REPO_URL },
  { label: "Security", href: `${REPO_URL}/blob/master/docs/security.md` },
] as const;
