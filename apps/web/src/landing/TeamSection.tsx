import { ArrowDown, ArrowRight, Database } from "lucide-react";
import { CARD, CONTAINER } from "./landing-content";
import { SectionHeading } from "./LandingPrimitives";
import {
  FLOW_END,
  FLOW_ROUTER,
  FLOW_START,
  FLOW_TEAM,
  TEAM_FEATURES,
  TEAM_MEMORY,
  TEAM_ROLES,
  TEAM_SECTION,
  type FlowStep,
} from "./team-content";

const NODE = "flex flex-col gap-2 rounded-lg border p-5";

function FlowArrow() {
  return (
    <li aria-hidden="true" className="flex items-center justify-center text-accent">
      <ArrowDown size={22} className="lg:hidden" />
      <ArrowRight size={22} className="hidden lg:block" />
    </li>
  );
}

function StepLabel({ children }: { readonly children: string }) {
  return <span className="text-xs font-bold uppercase tracking-[0.08em] text-accent-ink">{children}</span>;
}

function FlowNode({ step, tone = "plain" }: { readonly step: FlowStep; readonly tone?: "plain" | "accent" }) {
  const toneClass = tone === "accent" ? "border-accent bg-accent-soft" : "border-rule bg-paper";
  return (
    <li className={`${NODE} ${toneClass} lg:w-48`}>
      <StepLabel>{step.label}</StepLabel>
      <h3 className="text-lg font-bold leading-snug">{step.title}</h3>
      <p className="text-sm leading-relaxed text-ink-2">{step.body}</p>
    </li>
  );
}

function TeamNode() {
  return (
    <li className={`${NODE} border-rule-strong bg-paper-2 lg:flex-1`}>
      <StepLabel>{FLOW_TEAM.label}</StepLabel>
      <h3 className="text-lg font-bold leading-snug">{FLOW_TEAM.title}</h3>
      <ul aria-label="Roles" className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-2 xl:grid-cols-3">
        {TEAM_ROLES.map(({ name, job }) => (
          <li key={name} className="flex flex-col rounded-md border border-rule bg-paper px-3 py-2">
            <span className="text-sm font-bold">{name}</span>
            <span className="text-xs text-ink-3">{job}</span>
          </li>
        ))}
      </ul>
      <p className="text-sm leading-relaxed text-ink-2">{FLOW_TEAM.body}</p>
    </li>
  );
}

function MemoryBar() {
  return (
    <div className="flex items-start gap-3 rounded-lg border border-dashed border-accent bg-paper px-5 py-4 sm:items-center">
      <Database size={20} aria-hidden="true" className="mt-0.5 shrink-0 text-accent-ink sm:mt-0" />
      <p className="text-[15px] leading-relaxed text-ink-2">
        <span className="font-bold text-ink">{TEAM_MEMORY.title}.</span> {TEAM_MEMORY.body}
      </p>
    </div>
  );
}

/** How a task moves through an AI team: you → router → roles → you, over shared memory. */
function TeamDiagram() {
  return (
    <figure aria-label="How a task moves through your AI team" className="flex flex-col gap-4">
      <ol className="flex flex-col items-stretch gap-3 lg:flex-row">
        <FlowNode step={FLOW_START} />
        <FlowArrow />
        <FlowNode step={FLOW_ROUTER} tone="accent" />
        <FlowArrow />
        <TeamNode />
        <FlowArrow />
        <FlowNode step={FLOW_END} />
      </ol>
      <MemoryBar />
    </figure>
  );
}

function TeamFeatures() {
  return (
    <ul className="grid gap-6 md:grid-cols-2 lg:grid-cols-3">
      {TEAM_FEATURES.map(({ icon: Icon, title, body }) => (
        <li key={title} className={`${CARD} bg-paper`}>
          <span className="grid size-11 place-items-center rounded-md bg-accent-soft text-accent-ink">
            <Icon size={22} aria-hidden="true" />
          </span>
          <h3 className="text-xl font-bold">{title}</h3>
          <p className="leading-relaxed text-ink-2">{body}</p>
        </li>
      ))}
    </ul>
  );
}

export function TeamSection() {
  return (
    <section id="teams" aria-labelledby="teams-title" className="scroll-mt-6 bg-paper-2 py-24">
      <div className={`${CONTAINER} flex flex-col gap-12`}>
        <SectionHeading
          id="teams-title"
          eyebrow={TEAM_SECTION.eyebrow}
          title={TEAM_SECTION.title}
          lead={TEAM_SECTION.lead}
        />
        <TeamDiagram />
        <TeamFeatures />
      </div>
    </section>
  );
}
