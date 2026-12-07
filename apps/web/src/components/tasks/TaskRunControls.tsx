import type { AgentRun } from "@bitig/core";
import { useRunControl } from "../../hooks/useRunControl";

interface Props {
  readonly taskId: string;
  readonly run: AgentRun;
  readonly steer: boolean;
  readonly onSteerChange: (steer: boolean) => void;
}

function computeRunControlFlags(run: AgentRun) {
  const active = ["working", "waiting_for_approval", "waiting_subagent"].includes(run.state);
  const paused = Boolean(run.pauseRequested) && ["finished", "stopped"].includes(run.state);
  const canSteer = active && !run.pauseRequested;
  const visible = active || paused || run.state === "queued" || Boolean(run.pauseRequested);
  return { paused, canSteer, visible };
}

function SteerAndPauseButtons({
  steer,
  pending,
  onSteerChange,
  onPause,
}: {
  readonly steer: boolean;
  readonly pending: boolean;
  readonly onSteerChange: (steer: boolean) => void;
  readonly onPause: () => void;
}) {
  return (
    <>
      <button
        type="button"
        aria-pressed={steer}
        onClick={() => {
          onSteerChange(!steer);
        }}
        className="font-semibold text-accent-ink aria-pressed:underline focus-visible:outline-focus"
      >
        Steer mode
      </button>
      <button
        type="button"
        disabled={pending}
        onClick={onPause}
        className="focus-visible:outline-focus disabled:opacity-50"
      >
        Stop after current step
      </button>
    </>
  );
}

function ResumeAndStopButtons({
  paused,
  pending,
  onResume,
  onStop,
}: {
  readonly paused: boolean;
  readonly pending: boolean;
  readonly onResume: () => void;
  readonly onStop: () => void;
}) {
  return (
    <>
      {paused && (
        <button
          type="button"
          disabled={pending}
          onClick={onResume}
          className="font-semibold text-accent-ink focus-visible:outline-focus disabled:opacity-50"
        >
          Resume
        </button>
      )}
      <button
        type="button"
        disabled={pending}
        onClick={onStop}
        className="font-semibold text-danger focus-visible:outline-focus disabled:opacity-50"
      >
        Stop run
      </button>
    </>
  );
}

export function TaskRunControls({ taskId, run, steer, onSteerChange }: Props) {
  const { control, pending, error } = useRunControl(taskId, run);
  const { paused, canSteer, visible } = computeRunControlFlags(run);
  if (!visible) return null;
  const act = (action: "pause" | "resume" | "stop") => {
    void control({ action }).catch((failure: unknown) => {
      console.warn(`Run ${action} failed`, failure);
    });
  };
  return (
    <div className="flex flex-wrap items-center gap-2" aria-label="Run controls">
      {canSteer && (
        <SteerAndPauseButtons
          steer={steer}
          pending={pending}
          onSteerChange={onSteerChange}
          onPause={() => {
            act("pause");
          }}
        />
      )}
      <ResumeAndStopButtons
        paused={paused}
        pending={pending}
        onResume={() => {
          act("resume");
        }}
        onStop={() => {
          act("stop");
        }}
      />
      {error && (
        <span role="alert" className="text-danger">
          {error}
        </span>
      )}
    </div>
  );
}
