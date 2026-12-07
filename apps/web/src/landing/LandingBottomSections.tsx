import {
  APP_HREF,
  BACKENDS,
  CARD,
  CLOUD_HOST_FEATURES,
  CONTAINER,
  DOCS_URL,
  FOOTER_LINKS,
  FREE_MCP_REQUESTS,
  PLANS,
  REGISTER_HREF,
  SETTINGS_HREF,
} from "./landing-content";
import { ButtonLink, CheckList, SectionHeading, Tag } from "./LandingPrimitives";
import { RoadmapTimeline } from "./RoadmapTimeline";
import { ROADMAP_CHOICES, ROADMAP_MILESTONES, ROADMAP_SECTION } from "./roadmap";

function ManagedHostingCard() {
  return (
    <article className={`${CARD} items-start bg-paper p-8`}>
      <Tag>Managed</Tag>
      <h3 className="text-2xl font-bold tracking-tight">We run it for you</h3>
      <p className="leading-relaxed text-ink-2">
        Sign in, copy your MCP endpoint, and your agents are connected. Hosted on Cloudflare's edge.
      </p>
      <CheckList
        items={[
          "Remote MCP over HTTP with a bearer token",
          "Web dashboard included",
          "Nothing to install or maintain",
        ]}
      />
      <ButtonLink href={APP_HREF} variant="primary" className="mt-auto">
        Start free
      </ButtonLink>
    </article>
  );
}

function CloudHostingCard() {
  return (
    <article className={`${CARD} items-start bg-paper p-8`}>
      <Tag>T3 Code Cloud</Tag>
      <h3 className="text-2xl font-bold tracking-tight">T3 Cloud Hosts</h3>
      <p className="leading-relaxed text-ink-2">
        Connect one or more T3 Cloud Hosts so T3 Code agents can pick up tasks and ship PRs without keeping your laptop
        awake.
      </p>
      <CheckList items={CLOUD_HOST_FEATURES} />
      <ButtonLink href={SETTINGS_HREF} variant="secondary" className="mt-auto">
        Connect in Settings
      </ButtonLink>
    </article>
  );
}

function SelfHostedCard() {
  return (
    <article className={`${CARD} items-start bg-paper p-8`}>
      <Tag muted>Self-hosted</Tag>
      <h3 className="text-2xl font-bold tracking-tight">Keep it on your own machine</h3>
      <p className="leading-relaxed text-ink-2">
        Open source and storage-agnostic. Choose the backend that fits how you work.
      </p>
      <ul className="flex w-full flex-col gap-2">
        {BACKENDS.map(({ name, detail }) => (
          <li
            key={name}
            className="flex flex-wrap items-baseline gap-x-3 gap-y-1 rounded-md border border-rule bg-paper-2 px-4 py-3"
          >
            <span className="text-[15px] font-bold">{name}</span>
            <span className="text-sm text-ink-3">{detail}</span>
          </li>
        ))}
      </ul>
      <ButtonLink href={DOCS_URL} variant="secondary" external className="mt-auto">
        Read the self-hosting guide
      </ButtonLink>
    </article>
  );
}

export function HostingSection() {
  return (
    <section id="hosting" aria-labelledby="hosting-title" className="scroll-mt-6 bg-paper-2 py-24">
      <div className={`${CONTAINER} flex flex-col gap-12`}>
        <SectionHeading
          id="hosting-title"
          eyebrow="Managed, cloud hosts, or self-hosted"
          title="Run it our way, or yours."
          lead="Same app, same MCP tools, same dashboard. Pick where your tasks and agents live, and switch later. Export and backup work across every backend."
        />
        <div className="grid gap-6 lg:grid-cols-3">
          <ManagedHostingCard />
          <CloudHostingCard />
          <SelfHostedCard />
        </div>
      </div>
    </section>
  );
}

export function PricingSection() {
  return (
    <section id="pricing" aria-labelledby="pricing-title" className="scroll-mt-6 py-24">
      <div className={`${CONTAINER} flex flex-col gap-12`}>
        <SectionHeading
          id="pricing-title"
          eyebrow="Pricing"
          title="Free to start. Free forever to self-host."
          centered
        />
        <ul className="mx-auto grid w-full gap-6 lg:grid-cols-3">
          {PLANS.map((plan) => (
            <li
              key={plan.name}
              className={`${CARD} p-8 ${plan.featured ? "border-2 border-accent bg-paper-2" : "bg-paper"}`}
            >
              <div className="flex items-center justify-between gap-3">
                <h3 className="text-xl font-bold">{plan.name}</h3>
                {plan.badge && <Tag muted={!plan.featured}>{plan.badge}</Tag>}
              </div>
              <p className="flex items-baseline gap-2">
                <span className="font-display text-[2.75rem] font-extrabold tracking-tight">{plan.price}</span>
                <span className="text-sm text-ink-3">{plan.note}</span>
              </p>
              <p className="text-[15px] leading-relaxed text-ink-2">{plan.description}</p>
              <hr className="border-rule" />
              <CheckList items={plan.features} />
              <ButtonLink
                href={plan.cta.href}
                external={plan.cta.external}
                variant={plan.featured ? "primary" : "secondary"}
                className="mt-auto w-full"
                tracking={{ location: plan.cta.location, destination: plan.cta.destination }}
              >
                {plan.cta.label}
              </ButtonLink>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

export function RoadmapSection() {
  return (
    <section id="roadmap" aria-labelledby="roadmap-title" className="scroll-mt-6 bg-paper-2 py-24">
      <div className={`${CONTAINER} grid items-start gap-12 lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)] lg:gap-16`}>
        <div className="flex flex-col items-start gap-6 lg:sticky lg:top-10">
          <SectionHeading
            id="roadmap-title"
            eyebrow={ROADMAP_SECTION.eyebrow}
            title={ROADMAP_SECTION.title}
            lead={ROADMAP_SECTION.lead}
          />
          <p className="font-display text-lg font-extrabold tracking-tight text-ink">{ROADMAP_SECTION.tagline}</p>
          <div className="flex w-full flex-col gap-3 rounded-lg border border-rule bg-paper p-5">
            <p className="text-xs font-bold uppercase tracking-[0.08em] text-ink-3">{ROADMAP_SECTION.choiceHeading}</p>
            <dl className="flex flex-col gap-3">
              {ROADMAP_CHOICES.map(({ label, detail }) => (
                <div key={label} className="flex flex-col gap-0.5">
                  <dt className="text-sm font-bold text-ink">{label}</dt>
                  <dd className="text-sm leading-relaxed text-ink-2">{detail}</dd>
                </div>
              ))}
            </dl>
          </div>
          <ButtonLink
            href={REGISTER_HREF}
            variant="primary"
            tracking={{ location: "roadmap", destination: "register" }}
          >
            {ROADMAP_SECTION.ctaLabel}
          </ButtonLink>
        </div>
        <RoadmapTimeline milestones={ROADMAP_MILESTONES} />
      </div>
    </section>
  );
}

export function BottomCtaSection() {
  return (
    <section aria-labelledby="cta-title" className="py-24">
      <div className={CONTAINER}>
        <div className="flex flex-col items-center gap-5 rounded-lg bg-ink px-8 py-16 text-center md:px-16 md:py-18">
          <h2 id="cta-title" className="text-[2rem] font-extrabold tracking-tight text-paper md:text-[2.75rem]">
            Give your agents one place to work.
          </h2>
          <p className="max-w-xl text-lg leading-relaxed text-paper-3">
            Connect your first agent in under a minute. Your first {FREE_MCP_REQUESTS} MCP requests each month are on
            us.
          </p>
          <div className="flex flex-wrap justify-center gap-3">
            <ButtonLink href={APP_HREF} variant="primary" className="hover:bg-accent">
              Start free
            </ButtonLink>
            <ButtonLink href="#hosting" variant="secondary" external>
              Self-host it
            </ButtonLink>
          </div>
        </div>
      </div>
    </section>
  );
}

export function LandingFooter() {
  return (
    <footer className="border-t border-rule">
      <div className={`${CONTAINER} flex flex-col gap-4 pt-7 pb-10 sm:flex-row sm:items-center sm:justify-between`}>
        <p className="flex items-center gap-2.5">
          <img src="/logo.svg" alt="bitig" width={57} height={23} />
          <span className="text-sm text-ink-3">Old Turkic for “record”.</span>
        </p>
        <nav aria-label="Footer">
          <ul className="flex flex-wrap gap-x-7 gap-y-2">
            {FOOTER_LINKS.map(({ label, href }) => (
              <li key={label}>
                <a href={href} className="text-sm font-semibold text-ink-2 hover:text-ink">
                  {label}
                </a>
              </li>
            ))}
          </ul>
        </nav>
      </div>
    </footer>
  );
}
