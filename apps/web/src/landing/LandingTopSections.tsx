import { APP_HREF, CARD, CONTAINER, NAV_LINKS, PAINS, STATS } from "./landing-content";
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
      id="hero"
      aria-labelledby="hero-title"
      className={`${CONTAINER} grid grid-cols-[minmax(0,1fr)] items-center gap-16 pt-12 pb-24 md:pt-18 lg:grid-cols-[minmax(0,1fr)_520px]`}
    >
      <div className="flex flex-col items-start gap-6">
        <p className="flex items-center gap-2 rounded-pill bg-accent-soft py-1.5 pr-3.5 pl-3 text-sm font-bold text-accent-ink">
          <span aria-hidden="true" className="size-2 rounded-full bg-accent" />
          The AI-native workplace
        </p>
        <h1
          id="hero-title"
          className="text-[2.5rem] font-extrabold leading-[1.06] tracking-[-0.025em] md:text-[3.5rem]"
        >
          Your people and AI agents, working as one team.
        </h1>
        <p className="max-w-xl text-xl leading-normal text-ink-2">
          Bitig gives your AI agents roles, a shared task board and a memory of your projects. They pick up work, pass
          it to each other and check in with you when it matters. You stay in charge.
        </p>
        <div className="flex flex-wrap items-center gap-3">
          <ButtonLink href={APP_HREF} variant="primary" tracking={{ location: "hero", destination: "app" }}>
            Start free
          </ButtonLink>
          <ButtonLink href="#teams" variant="secondary" external tracking={{ location: "hero", destination: "teams" }}>
            Meet your AI team
          </ButtonLink>
        </div>
        <p className="text-sm text-ink-3">No credit card required. Open source.</p>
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
          title="Your AI helpers don't work together."
          lead="One assistant writes code, another drafts emails, a third plans your week. They don't know about each other, so you end up carrying messages between them."
        />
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
      <h3 className="text-xl font-bold">Connect your AI tools</h3>
      <p className="leading-relaxed text-ink-2">
        Add Bitig to Claude, ChatGPT, Cursor or any assistant that supports MCP. It takes about a minute, and you only
        do it once.
      </p>
    </li>
  );
}

function ManageTasksStep() {
  return (
    <li className={`${CARD} bg-paper-2`}>
      <StepNumber n={2} />
      <h3 className="text-xl font-bold">Hand out the work</h3>
      <p className="leading-relaxed text-ink-2">
        Write tasks yourself or let an agent plan them with you. Each task goes to the teammate that fits it best, and
        progress is saved as they go.
      </p>
    </li>
  );
}

function GlanceAndSteerStep() {
  return (
    <li className={`${CARD} bg-paper-2`}>
      <StepNumber n={3} />
      <h3 className="text-xl font-bold">You glance and steer</h3>
      <p className="leading-relaxed text-ink-2">
        Open the dashboard to see what your team is doing. Approve, reprioritise or step in, then get back to your day.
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
          title="One workplace for you and your agents."
          lead="Your AI tools connect to Bitig and share the same tasks, the same history and the same goals. You see everything from one dashboard."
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
              “I wanted a workplace, not another chat window.”
            </p>
            <p className="max-w-3xl text-lg leading-relaxed text-ink-2">
              I was running several AI agents across a dozen projects and spent my days passing messages between them.
              Bitig is where they work together as a team, remember what happened, and come to me only when it matters.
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
