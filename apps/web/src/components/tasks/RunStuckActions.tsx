import { useState } from "react";
import { RUN_CONTROL_TEXT_MAX, type AgentRun } from "@bitig/core";
import { useRunControl } from "../../hooks/useRunControl";

export function RunStuckActions({ taskId, run }: { readonly taskId: string; readonly run: AgentRun }) {
  const [text, setText] = useState("");
  const { control, pending, error } = useRunControl(taskId, run);
  const send = (action: "steer" | "stop") => {
    void control(action === "steer" ? { action, text: text.trim() } : { action }).catch((failure: unknown) => {
      console.warn(`Stuck run ${action} failed`, failure);
    });
  };
  return (
    <form
      className="mt-1 flex flex-wrap items-center gap-1.5"
      aria-label="Stuck run controls"
      onSubmit={(event) => {
        event.preventDefault();
        if (text.trim()) send("steer");
      }}
    >
      <input
        aria-label="Steering instructions"
        value={text}
        onChange={(event) => {
          setText(event.target.value);
        }}
        maxLength={RUN_CONTROL_TEXT_MAX}
        disabled={pending}
        className="rounded-md border border-rule bg-paper px-2 py-1"
        placeholder="Give the run direction"
      />
      <button type="submit" disabled={pending || !text.trim()} className="rounded-md border border-rule px-2 py-1">
        Steer
      </button>
      <button
        type="button"
        disabled={pending}
        onClick={() => {
          send("stop");
        }}
        className="rounded-md border border-danger/40 px-2 py-1 text-danger"
      >
        Stop run
      </button>
      {error && (
        <span role="alert" className="text-danger">
          {error}
        </span>
      )}
    </form>
  );
}
