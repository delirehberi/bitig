import {
  APP_HREF,
  CARD,
  CONTAINER,
  FREE_MCP_REQUESTS,
  MCP_CONFIG,
  MCP_TOOLS,
  NAV_LINKS,
  PAINS,
  STATS,
  TOOLS,
} from "./landing-content";
import { ButtonLink, Logo, ProductMock, SectionHeading, StepNumber } from "./LandingPrimitives";

export function LandingHeader() {
  return (
    <header className={`${CONTAINER} flex items-center justify-between gap-6 py-5`}>
      <a href="/" aria-label="Bitig home">
        <Logo />
      </a>
      <nav aria-label="Landing" className="hidden lg:block">
        <ul className="flex items-center gap-7 xl:gap-9">
          {NAV_LINKS.map(({ label, href }) => (
            <li key={label}>
              <a href={href} className="text-[15px] font-semibold text-ink-2 hover:text-ink">
                {label}
              </a>
            </li>
          ))}
        </ul>
      </nav>
      <div className="flex items-center gap-2">
        <ButtonLink
          href={APP_HREF}
          variant="ghost"
          className="hidden sm:inline-flex"
          tracking={{ location: "header", destination: "app" }}
        >
          Sign in
        </ButtonLink>
        <ButtonLink href={APP_HREF} variant="primary" tracking={{ location: "header", destination: "app" }}>
          Start free
        </ButtonLink>
      </div>
    </header>
  );
}

export function HeroSection() {
  return (
    <section
      aria-labelledby="hero-title"
      className={`${CONTAINER} grid grid-cols-[minmax(0,1fr)] items-center gap-16 pt-12 pb-24 md:pt-18 lg:grid-cols-[minmax(0,1fr)_520px]`}
    >
      <div className="flex flex-col items-start gap-6">
        <p className="flex items-center gap-2 rounded-pill bg-accent-soft py-1.5 pr-3.5 pl-3 text-sm font-bold text-accent-ink">
          <span aria-hidden="true" className="size-2 rounded-full bg-accent" />
          AI-first task manager
        </p>
        <h1
          id="hero-title"
          className="text-[2.5rem] font-extrabold leading-[1.06] tracking-[-0.025em] md:text-[3.5rem]"
        >
          One task list for every AI you work with.
        </h1>
        <p className="max-w-xl text-xl leading-normal text-ink-2">
          You're using a lot of AI models, tools and agents. How do you keep track of all the tasks? Bitig gives
          Claude, Cursor, your CLI agents and you the same board, over MCP.
        </p>
        <div className="flex flex-wrap items-center gap-3">
          <ButtonLink href={APP_HREF} variant="primary" tracking={{ location: "hero", destination: "app" }}>
            Start free: {FREE_MCP_REQUESTS} MCP requests
          </ButtonLink>
          <ButtonLink
            href="#hosting"
            variant="secondary"
            external
            tracking={{ location: "hero", destination: "hosting" }}
          >
            Self-host it
          </ButtonLink>
        </div>
        <p className="text-sm text-ink-3">No credit card. Open source. Your tasks stay in Markdown or D1.</p>
      </div>
      <ProductMock />
    </section>
  );
}

export function ProblemSection() {
  return (
    <section aria-labelledby="problem-title" className="bg-paper-2 py-24">
      <div className={`${CONTAINER} flex flex-col gap-12`}>
        <SectionHeading
          id="problem-title"
          eyebrow="The problem"
          title="Every agent keeps its own to-do list."
          lead="Claude Code plans in one terminal, Cursor in another, ChatGPT in a browser tab, and your own notes somewhere else. Nobody sees the whole picture, including you."
        />
        <ul aria-label="Tools" className="flex flex-wrap gap-2.5">
          {TOOLS.map((tool) => (
            <li
              key={tool}
              className="rounded-pill border border-rule-strong bg-paper px-3.5 py-2 font-mono text-sm font-medium text-ink-2"
            >
              {tool}
            </li>
          ))}
        </ul>
        <ul className="grid gap-6 md:grid-cols-3">
          {PAINS.map(({ icon: Icon, title, body }) => (
            <li key={title} className={`${CARD} bg-paper`}>
              <span className="grid size-11 place-items-center rounded-md bg-accent-soft text-accent-ink">
                <Icon size={22} aria-hidden="true" />
              </span>
              <h3 className="text-xl font-bold">{title}</h3>
              <p className="leading-relaxed text-ink-2">{body}</p>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

function ConnectAgentsStep() {
  return (
    <li className={`${CARD} bg-paper-2`}>
      <StepNumber n={1} />
      <h3 className="text-xl font-bold">Connect your agents</h3>
      <p className="leading-relaxed text-ink-2">
        Add Bitig as an MCP server once. It works with Claude, Cursor, Codex and anything else that speaks MCP.
      </p>
      <pre className="overflow-x-auto rounded-md bg-ink px-4 py-3.5 font-mono text-xs leading-normal text-paper-3">
        <code>{MCP_CONFIG}</code>
      </pre>
    </li>
  );
}

function ManageTasksStep() {
  return (
    <li className={`${CARD} bg-paper-2`}>
      <StepNumber n={2} />
      <h3 className="text-xl font-bold">Agents manage tasks</h3>
      <p className="leading-relaxed text-ink-2">
        Agents create, update and close tasks themselves, scoped to the project linked in your repo's{" "}
        <code>.bitig</code> file.
      </p>
      <ul aria-label="MCP tools" className="flex flex-wrap gap-2">
        {MCP_TOOLS.map((tool) => (
          <li
            key={tool}
            className="rounded-pill bg-accent-soft px-2.5 py-1 font-mono text-[13px] font-medium text-accent-ink"
          >
            {tool}
          </li>
        ))}
      </ul>
    </li>
  );
}

function GlanceAndSteerStep() {
  return (
    <li className={`${CARD} bg-paper-2`}>
      <StepNumber n={3} />
      <h3 className="text-xl font-bold">You glance and steer</h3>
      <p className="leading-relaxed text-ink-2">
        Open the dashboard to see what every agent is working on, by project. Reprioritise, then get back to building.
      </p>
      <dl className="flex flex-col gap-2">
        {STATS.map(({ label, value, tone }) => (
          <div
            key={label}
            className="flex items-center justify-between rounded-[12px] border border-rule bg-paper px-3.5 py-2.5"
          >
            <dt className="text-sm font-semibold text-ink-2">{label}</dt>
            <dd className={`font-display text-lg font-bold tabular-nums ${tone}`}>{value}</dd>
          </div>
        ))}
      </dl>
    </li>
  );
}

export function HowItWorksSection() {
  return (
    <section id="how-it-works" aria-labelledby="how-title" className="scroll-mt-6 py-24">
      <div className={`${CONTAINER} flex flex-col gap-12`}>
        <SectionHeading
          id="how-title"
          eyebrow="How it works"
          title="One board. Every agent writes to it."
          lead="Bitig speaks the Model Context Protocol, so any MCP-capable agent can read and update your tasks. You stay in the loop from the dashboard."
        />
        <ol className="grid gap-6 md:grid-cols-3">
          <ConnectAgentsStep />
          <ManageTasksStep />
          <GlanceAndSteerStep />
        </ol>
      </div>
    </section>
  );
}

export function FounderQuoteSection() {
  return (
    <section aria-label="Why Bitig exists" className="pb-24 md:pt-6">
      <div className={CONTAINER}>
        <figure className="flex flex-col gap-6 rounded-lg bg-accent-soft px-8 py-12 md:px-16 md:py-14">
          <blockquote className="flex flex-col gap-6">
            <p className="font-display text-[2rem] font-extrabold leading-tight tracking-tight text-accent-ink md:text-[2.5rem]">
              “I built it for myself, and it can be yours.”
            </p>
            <p className="max-w-3xl text-lg leading-relaxed text-ink-2">
              I was running Claude, Cursor and a handful of CLI agents across a dozen repos, and losing track of who
              was doing what. Bitig is the task manager I wanted: plain files when I'm local, the edge when I'm not,
              and one MCP endpoint for every agent.
            </p>
          </blockquote>
          <figcaption className="flex items-center gap-3">
            <span
              aria-hidden="true"
              className="grid size-11 place-items-center rounded-full bg-accent-ink font-display text-lg font-bold text-paper"
            >
              E
            </span>
            <span className="flex flex-col">
              <span className="font-bold">Emre</span>
              <span className="text-sm text-ink-3">Maker of Bitig</span>
            </span>
          </figcaption>
        </figure>
      </div>
    </section>
  );
}
