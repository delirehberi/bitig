import { useState } from "react";
import type { RunNotificationLevel } from "@bitig/core";
import { render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { RunNotificationLevelToggle } from "./RunNotificationLevelToggle";

function ControlledToggle({
  initial,
  projectDefault,
  placement = "task-header",
  onSave,
}: {
  readonly initial?: RunNotificationLevel | undefined;
  readonly projectDefault?: RunNotificationLevel | undefined;
  readonly placement?: "task-header" | "run-header";
  readonly onSave?: (level: RunNotificationLevel | null) => unknown;
}) {
  const [value, setValue] = useState<RunNotificationLevel | undefined>(initial);
  return (
    <RunNotificationLevelToggle
      placement={placement}
      value={value}
      projectDefault={projectDefault}
      onChange={async (next) => {
        await onSave?.(next);
        setValue(next ?? undefined);
      }}
    />
  );
}

describe("RunNotificationLevelToggle (BIT-290)", () => {
  it("inherits the project default (falling back to blocked_only) and labels it explicitly", () => {
    render(
      <RunNotificationLevelToggle
        placement="task-header"
        value={undefined}
        onChange={vi.fn()}
      />,
    );

    const wrapper = screen.getByTestId("notification-level-toggle-task-header");
    expect(wrapper).toHaveAttribute("data-level", "blocked_only");
    expect(wrapper).toHaveAttribute("data-inherited", "true");

    const select = screen.getByRole("combobox", { name: "Task run notifications" });
    expect(select).toHaveValue("");
    expect(screen.getByRole("option", { name: "Default (Blocked only)" })).toBeInTheDocument();
  });

  it("reflects a non-default project level when inherited and cycles through all levels plus reset", async () => {
    const user = userEvent.setup();
    const onSave = vi.fn();

    render(<ControlledToggle projectDefault="milestones" onSave={onSave} />);

    const wrapper = screen.getByTestId("notification-level-toggle-task-header");
    const select = screen.getByRole("combobox", { name: "Task run notifications" });
    expect(wrapper).toHaveAttribute("data-level", "milestones");
    expect(wrapper).toHaveAttribute("data-inherited", "true");
    expect(screen.getByRole("option", { name: "Default (Milestones)" })).toBeInTheDocument();

    await user.selectOptions(select, "silent");
    expect(onSave).toHaveBeenLastCalledWith("silent");
    expect(wrapper).toHaveAttribute("data-level", "silent");
    expect(wrapper).toHaveAttribute("data-inherited", "false");

    await user.selectOptions(select, "blocked_only");
    expect(onSave).toHaveBeenLastCalledWith("blocked_only");
    expect(wrapper).toHaveAttribute("data-level", "blocked_only");

    await user.selectOptions(select, "milestones");
    expect(onSave).toHaveBeenLastCalledWith("milestones");
    expect(wrapper).toHaveAttribute("data-level", "milestones");

    await user.selectOptions(select, "");
    expect(onSave).toHaveBeenLastCalledWith(null);
    expect(wrapper).toHaveAttribute("data-level", "milestones");
    expect(wrapper).toHaveAttribute("data-inherited", "true");
  });

  it("shows optimistic selection while saving and reverts cleanly if saving fails", async () => {
    const user = userEvent.setup();
    let rejectSave!: (err: Error) => void;
    const onChange = vi.fn(
      () =>
        new Promise<void>((_resolve, reject) => {
          rejectSave = reject;
        }),
    );

    render(
      <RunNotificationLevelToggle
        placement="run-header"
        size="xs"
        value="blocked_only"
        onChange={onChange}
      />,
    );

    const wrapper = screen.getByTestId("notification-level-toggle-run-header");
    const select = screen.getByRole("combobox", { name: "Run notifications" });

    await user.selectOptions(select, "silent");
    expect(wrapper).toHaveAttribute("data-level", "silent");
    expect(select).toHaveValue("silent");

    rejectSave(new Error("network down"));
    await waitFor(() => {
      expect(wrapper).toHaveAttribute("data-level", "blocked_only");
      expect(select).toHaveValue("blocked_only");
    });
  });

  it("stops click propagation and uses mobile-friendly touch sizing", async () => {
    const user = userEvent.setup();
    const parentClick = vi.fn();

    render(
      <div onClick={parentClick}>
        <RunNotificationLevelToggle
          placement="run-header"
          size="xs"
          value={undefined}
          onChange={vi.fn()}
        />
      </div>,
    );

    const wrapper = screen.getByTestId("notification-level-toggle-run-header");
    expect(wrapper.className).toContain("min-h-7");
    await user.click(wrapper);
    expect(parentClick).not.toHaveBeenCalled();
  });
});
