import { Check } from "lucide-react";
import {
  ROADMAP_STATUS_LABELS,
  sortRoadmapMilestones,
  type RoadmapMilestone,
  type RoadmapStatus,
} from "./roadmap";

interface StatusStyle {
  readonly badge: string;
  readonly card: string;
  readonly connector: string;
}

const STATUS_STYLES: Readonly<Record<RoadmapStatus, StatusStyle>> = {
  completed: {
    badge: "bg-ok-soft text-ok",
    card: "border border-rule bg-paper",
    connector: "w-px bg-ok",
  },
  upcoming: {
    badge: "bg-accent-ink text-paper",
    card: "border-2 border-accent bg-paper shadow-[0_16px_36px_-14px_rgb(89_56_31/0.14)]",
    connector: "w-px bg-rule-strong",
  },
  up_next: {
    badge: "bg-accent-soft text-accent-ink",
    card: "border border-rule-strong bg-paper",
    connector: "w-px bg-rule-strong",
  },
  planned: {
    badge: "bg-paper-3 text-ink-2",
    card: "border border-dashed border-rule-strong bg-paper-2",
    connector: "w-0 border-l border-dashed border-rule-strong",
  },
  long_term: {
    badge: "border border-rule-strong bg-paper-2 text-ink-3",
    card: "border border-dashed border-rule bg-paper-2",
    connector: "w-0 border-l border-dashed border-rule-strong",
  },
};

function TimelineMarker({
  status,
  highlighted,
}: {
  readonly status: RoadmapStatus;
  readonly highlighted: boolean;
}) {
  if (status === "completed") {
    return (
      <span
        aria-hidden="true"
        className="mt-5 grid size-6 shrink-0 place-items-center rounded-full bg-ok text-paper sm:mt-6"
      >
        <Check size={14} strokeWidth={2.75} />
      </span>
    );
  }

  if (highlighted || status === "upcoming") {
    return (
      <span
        aria-hidden="true"
        className="mt-5 grid size-6 shrink-0 place-items-center rounded-full bg-accent-ink ring-4 ring-accent-soft sm:mt-6"
      >
        <span className="size-2 rounded-full bg-paper" />
      </span>
    );
  }

  if (status === "up_next") {
    return (
      <span
        aria-hidden="true"
        className="mt-5 grid size-6 shrink-0 place-items-center rounded-full border-2 border-accent bg-paper sm:mt-6"
      >
        <span className="size-2 rounded-full bg-accent" />
      </span>
    );
  }

  if (status === "long_term") {
    return (
      <span
        aria-hidden="true"
        className="mt-5 size-6 shrink-0 rounded-full border border-dashed border-rule-strong bg-paper-2 sm:mt-6"
      />
    );
  }

  return (
    <span
      aria-hidden="true"
      className="mt-5 size-6 shrink-0 rounded-full border-2 border-rule-strong bg-paper-2 sm:mt-6"
    />
  );
}

interface RoadmapTimelineProps {
  readonly milestones: readonly RoadmapMilestone[];
}

export function RoadmapTimeline({ milestones }: RoadmapTimelineProps) {
  const ordered = sortRoadmapMilestones(milestones);

  return (
    <ol aria-label="Product roadmap milestones" className="flex min-w-0 flex-col">
      {ordered.map((milestone, index) => {
        const isLast = index === ordered.length - 1;
        const isHighlighted = milestone.highlighted ?? milestone.status === "upcoming";
        const style = STATUS_STYLES[milestone.status];
        const cardClasses = isHighlighted ? STATUS_STYLES.upcoming.card : style.card;
        const stepLabel = String(milestone.order).padStart(2, "0");

        return (
          <li
            key={milestone.id}
            aria-current={isHighlighted ? "step" : undefined}
            className="grid grid-cols-[24px_minmax(0,1fr)] gap-x-4 sm:gap-x-5"
          >
            <div className="flex flex-col items-center">
              <TimelineMarker status={milestone.status} highlighted={isHighlighted} />
              {!isLast && <span aria-hidden="true" className={`my-1.5 flex-1 ${style.connector}`} />}
            </div>
            <div className={isLast ? "min-w-0 pb-0" : "min-w-0 pb-4"}>
              <article
                data-roadmap-status={milestone.status}
                data-highlighted={isHighlighted ? "true" : undefined}
                className={`rounded-lg p-5 sm:p-6 ${cardClasses}`}
              >
                <div className="flex flex-wrap items-center gap-2">
                  <span className={`rounded-pill px-2.5 py-1 text-xs font-bold ${style.badge}`}>
                    {ROADMAP_STATUS_LABELS[milestone.status]}
                  </span>
                  {milestone.targetDate && (
                    <span className="rounded-pill bg-accent-soft px-2.5 py-1 font-mono text-xs font-semibold text-accent-ink">
                      Target release: {milestone.targetDate}
                    </span>
                  )}
                  <span
                    aria-hidden="true"
                    className="ml-auto font-mono text-xs font-medium text-ink-3 tabular-nums"
                  >
                    {stepLabel}
                  </span>
                </div>
                <h3 className="mt-3 text-xl font-bold tracking-tight text-ink">{milestone.title}</h3>
                <p className="mt-1.5 leading-relaxed text-ink-2">{milestone.description}</p>
              </article>
            </div>
          </li>
        );
      })}
    </ol>
  );
}
