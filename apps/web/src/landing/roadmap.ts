export type RoadmapStatus = "completed" | "upcoming" | "up_next" | "planned" | "long_term";

export interface RoadmapMilestone {
  readonly id: string;
  readonly order: number;
  readonly title: string;
  readonly description: string;
  readonly status: RoadmapStatus;
  readonly targetDate?: string;
  readonly highlighted?: boolean;
}

export interface RoadmapChoiceItem {
  readonly label: string;
  readonly detail: string;
}

export const ROADMAP_STATUS_LABELS: Readonly<Record<RoadmapStatus, string>> = {
  completed: "Completed",
  upcoming: "Upcoming",
  up_next: "Up next",
  planned: "Planned",
  long_term: "Long-term vision",
};

export const ROADMAP_SECTION = {
  eyebrow: "THE ROAD AHEAD",
  title: "From managing tasks to orchestrating work.",
  lead: "Bitig is evolving into an independent AI workplace. Follow our progress as we remove infrastructure barriers, expand model access, and make AI-powered execution accessible to every team.",
  tagline: "Your models. Your infrastructure. Your choice.",
  choiceHeading: "Planned flexibility",
  ctaLabel: "Create a free account",
} as const;

export const ROADMAP_CHOICES: readonly RoadmapChoiceItem[] = [
  {
    label: "Models",
    detail: "Use existing AI subscriptions, your own API keys, or prepaid Bitig AI Credits as they roll out.",
  },
  {
    label: "Infrastructure",
    detail: "Run work locally, on customer-owned hosts, or in managed on-demand cloud environments.",
  },
] as const;

export const ROADMAP_MILESTONES: readonly RoadmapMilestone[] = [
  {
    id: "mcp-task-manager",
    order: 1,
    status: "completed",
    title: "MCP-first Task Manager",
    description:
      "Manage projects and tasks directly from AI assistants through MCP integrations. bitig-cli helps configure agent MCP connections and skills.",
  },
  {
    id: "t3code-orchestration",
    order: 2,
    status: "completed",
    title: "T3Code-backed AI Agent Orchestration",
    description:
      "T3 Code-backed execution across connected hosts, with automatic task decomposition, model selection, dependency management, parallel execution, and automated code review.",
  },
  {
    id: "bitig-agent",
    order: 3,
    status: "upcoming",
    highlighted: true,
    targetDate: "December 7–13, 2026",
    title: "bitig-agent",
    description:
      "Native execution runtime planned to replace the T3 Code backend, with simplified installation, automatic host registration, and support for existing AI subscriptions through compatible coding agents.",
  },
  {
    id: "simplified-ux",
    order: 4,
    status: "up_next",
    title: "Simplified User Experience",
    description:
      "Planned improvements for guided onboarding, easier project configuration, streamlined task creation, and improved execution visibility.",
  },
  {
    id: "bitig-ai-credits",
    order: 5,
    status: "planned",
    title: "Bitig AI Credits",
    description:
      "Planned unified prepaid balance to access multiple AI providers and pay for actual usage without requiring separate AI subscriptions.",
  },
  {
    id: "on-demand-cloud-execution",
    order: 6,
    status: "planned",
    title: "On-demand Cloud Execution",
    description:
      "Planned temporary cloud environments with usage-based billing: connect a repository, assign tasks, and receive pull requests without installing local execution tools.",
  },
  {
    id: "ai-native-workplace",
    order: 7,
    status: "long_term",
    title: "AI-native Workplace",
    description:
      "A unified, model-independent workplace envisioned to extend beyond software development into other knowledge-work workflows.",
  },
];

export function sortRoadmapMilestones(
  milestones: readonly RoadmapMilestone[],
): readonly RoadmapMilestone[] {
  return [...milestones].sort((left, right) => left.order - right.order);
}
