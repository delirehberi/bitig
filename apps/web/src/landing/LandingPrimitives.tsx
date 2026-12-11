import { Check } from "lucide-react";
import type { ReactNode } from "react";
import { Link } from "../routing/Link";
import { trackEvent } from "../services/analytics";
import { MOCK_TASKS } from "./landing-content";

type ButtonVariant = "primary" | "secondary" | "ghost";

const BUTTON_BASE =
  "inline-flex items-center justify-center gap-2 whitespace-nowrap rounded-pill px-5 py-3 font-bold transition-colors";

const BUTTON_VARIANTS: Record<ButtonVariant, string> = {
  primary: "bg-accent-ink text-paper hover:bg-ink",
  secondary: "border border-rule-strong bg-paper text-ink hover:bg-paper-3",
  ghost: "text-ink hover:bg-paper-3",
};

/** Where a CTA sits and where it leads. Both are fixed labels, never URLs or user data. */
interface CtaTracking {
  readonly location: string;
  readonly destination: string;
}

interface ButtonLinkProps {
  readonly href: string;
  readonly variant: ButtonVariant;
  readonly external?: boolean;
  readonly className?: string;
  /** Omit for CTAs that are not part of the activation funnel report. */
  readonly tracking?: CtaTracking;
  readonly children: ReactNode;
}

/** Call-to-action link styled as a button: in-app paths route without a reload. */
export function ButtonLink({ href, variant, external = false, className = "", tracking, children }: ButtonLinkProps) {
  const classes = `${BUTTON_BASE} ${BUTTON_VARIANTS[variant]} ${className}`;
  const handleClick = tracking
    ? () => {
        trackEvent("cta_click", { location: tracking.location, destination: tracking.destination });
      }
    : undefined;
  if (external) {
    return (
      <a href={href} className={classes} onClick={handleClick}>
        {children}
      </a>
    );
  }
  return (
    <Link href={href} className={classes} onClick={handleClick}>
      {children}
    </Link>
  );
}

function Eyebrow({ children }: { readonly children: ReactNode }) {
  return <p className="text-sm font-bold uppercase tracking-[0.08em] text-accent-ink">{children}</p>;
}

export function SectionHeading({
  id,
  eyebrow,
  title,
  lead,
  centered = false,
}: {
  readonly id: string;
  readonly eyebrow: string;
  readonly title: string;
  readonly lead?: string;
  readonly centered?: boolean;
}) {
  return (
    <div className={`flex flex-col gap-3.5 ${centered ? "items-center text-center" : ""}`}>
      <Eyebrow>{eyebrow}</Eyebrow>
      <h2 id={id} className="max-w-3xl text-[2rem] font-extrabold leading-tight tracking-tight md:text-[2.625rem]">
        {title}
      </h2>
      {lead && <p className="max-w-2xl text-lg leading-relaxed text-ink-2">{lead}</p>}
    </div>
  );
}

export function Logo() {
  return <img src="/logo.svg" alt="bitig" width={81} height={32} />;
}

function mockCheckboxClass(state: (typeof MOCK_TASKS)[number]["state"]): string {
  if (state === "done") return "bg-ok";
  if (state === "in_progress") return "border-[1.5px] border-accent";
  return "border-[1.5px] border-rule-strong";
}

function MockTaskRow({ task }: { readonly task: (typeof MOCK_TASKS)[number] }) {
  const { title, owner, state } = task;
  return (
    <li className="flex items-center gap-3 rounded-md border border-rule bg-paper px-3.5 py-3">
      <span aria-hidden="true" className={`size-[18px] shrink-0 rounded-[6px] ${mockCheckboxClass(state)}`} />
      <span
        className={`min-w-0 flex-1 truncate text-[15px] font-semibold ${
          state === "done" ? "text-ink-3 line-through" : "text-ink"
        }`}
      >
        {title}
      </span>
      <span
        className={`rounded-pill px-2 py-0.5 font-mono text-xs font-medium ${
          owner === "you" ? "bg-paper-3 text-ink-2" : "bg-accent-soft text-accent-ink"
        }`}
      >
        {owner === "you" ? "you" : `@${owner}`}
      </span>
    </li>
  );
}

export function ProductMock() {
  return (
    <figure
      aria-label="A Bitig task board shared by an AI team"
      className="w-full max-w-[520px] rounded-lg border border-rule bg-paper-2 shadow-[0_24px_48px_-12px_rgb(89_56_31/0.12)]"
    >
      <div className="flex items-center justify-between px-5 py-4">
        <span className="font-display font-bold">bitig · Tasks</span>
        <span className="flex items-center gap-1.5 rounded-pill bg-ok-soft px-2.5 py-1 text-xs font-semibold text-ok">
          <span aria-hidden="true" className="size-[7px] rounded-full bg-ok" />4 teammates working
        </span>
      </div>
      <ul className="flex flex-col gap-1.5 px-3 pb-3">
        {MOCK_TASKS.map((task) => (
          <MockTaskRow key={task.title} task={task} />
        ))}
        <li className="flex flex-col gap-1 rounded-md bg-ink px-4 py-3 font-mono text-xs">
          <span className="truncate text-paper-3">
            → Developer handed “Build the new sign-up page” to Code Reviewer
          </span>
          <span className="text-accent-soft">✓ waiting for review · just now</span>
        </li>
      </ul>
    </figure>
  );
}

export function CheckList({ items }: { readonly items: readonly string[] }) {
  return (
    <ul className="flex flex-col gap-3">
      {items.map((item) => (
        <li key={item} className="flex items-start gap-2.5 text-ink-2">
          <Check size={18} strokeWidth={2.5} aria-hidden="true" className="mt-0.5 shrink-0 text-ok" />
          {item}
        </li>
      ))}
    </ul>
  );
}

export function StepNumber({ n }: { readonly n: number }) {
  return (
    <span className="self-start rounded-pill bg-accent-ink px-3 py-1 font-display text-[15px] font-bold text-paper">
      {n}
    </span>
  );
}

export function Tag({ muted = false, children }: { readonly muted?: boolean; readonly children: ReactNode }) {
  return (
    <span
      className={`rounded-pill px-2.5 py-1 text-xs font-bold ${
        muted ? "bg-paper-3 text-ink-2" : "bg-accent-soft text-accent-ink"
      }`}
    >
      {children}
    </span>
  );
}
