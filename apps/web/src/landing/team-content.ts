import { BrainCircuit, Gauge, ShieldCheck, Sparkles, Users, type LucideIcon } from "lucide-react";

/* Copy for the "AI teams" section. Role names match the seeded role templates. */

export const TEAM_SECTION = {
  eyebrow: "AI teams",
  title: "An AI team that works like a real one.",
  lead: "Give each agent a role. Bitig's AI router decides who takes each task, how much model power it needs, and who picks it up next. Everyone shares one project memory, and you approve what matters.",
} as const;

export interface TeamRole {
  readonly name: string;
  readonly job: string;
}

export const TEAM_ROLES: readonly TeamRole[] = [
  { name: "Project Manager", job: "Plans the work" },
  { name: "Developer", job: "Builds and fixes" },
  { name: "Code Reviewer", job: "Checks quality" },
  { name: "DevOps Engineer", job: "Keeps things running" },
  { name: "Marketing Assistant", job: "Drafts the words" },
];

export interface FlowStep {
  readonly label: string;
  readonly title: string;
  readonly body: string;
}

export const FLOW_START: FlowStep = {
  label: "You",
  title: "Create or approve a task",
  body: "Write it yourself, or approve one an agent suggested.",
};

export const FLOW_ROUTER: FlowStep = {
  label: "AI router",
  title: "Decides who and how",
  body: "Picks the right teammate and the right power level for the job.",
};

export const FLOW_TEAM: FlowStep = {
  label: "Your AI team",
  title: "Does the work together",
  body: "Teammates hand work to each other, like a developer passing to a reviewer.",
};

export const FLOW_END: FlowStep = {
  label: "You",
  title: "Review and approve",
  body: "See the result, steer, or send it back.",
};

export const TEAM_MEMORY = {
  title: "Shared project memory",
  body: "Every teammate reads from it and adds to it, so nobody starts from zero.",
} as const;

export const TEAM_FEATURES: readonly { icon: LucideIcon; title: string; body: string }[] = [
  {
    icon: Users,
    title: "Roles",
    body: "Start from ready-made roles and shape them to fit your team: their instructions, their tools and who they hand work to.",
  },
  {
    icon: Gauge,
    title: "Smart decisions",
    body: "The AI router matches each task to a role and a power level, so simple jobs stay cheap and hard ones get the strongest models.",
  },
  {
    icon: Sparkles,
    title: "Autonomy you control",
    body: "Set each role to manual, supervised or autonomous. Autonomous teammates pick up approved work and move it forward on their own.",
  },
  {
    icon: BrainCircuit,
    title: "Shared memory",
    body: "Decisions, findings and progress are saved to the project, so the next teammate continues where the last one stopped.",
  },
  {
    icon: ShieldCheck,
    title: "You stay in charge",
    body: "Tasks from agents wait for your approval, and each role can have a budget. Nothing important happens behind your back.",
  },
];
