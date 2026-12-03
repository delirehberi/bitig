import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { describe, expect, it, vi } from "vitest";
import { TaskRunBanner } from "./TaskRunBanner";

describe("TaskRunBanner", () => {
  it("renders title, message, declarative action buttons, and inline children slot (#BIT-301)", async () => {
    const user = userEvent.setup();
    const onResume = vi.fn();

    render(
      <TaskRunBanner
        tone="warning"
        title="Paused until 15:00, all providers at limit"
        message="Bitig will resume automatically once a provider is ready."
        actions={[{ id: "resume", label: "Resume now", variant: "primary", onClick: onResume }]}
      >
        <button type="button">Continue on gpt-5.4</button>
      </TaskRunBanner>,
    );

    const banner = screen.getByTestId("task-run-banner");
    expect(banner).toHaveAttribute("data-tone", "warning");
    expect(banner).toHaveAttribute("role", "status");
    expect(banner).toHaveTextContent("Paused until 15:00, all providers at limit");
    expect(banner).toHaveTextContent("Bitig will resume automatically once a provider is ready.");

    await user.click(screen.getByRole("button", { name: "Resume now" }));
    expect(onResume).toHaveBeenCalledTimes(1);
    expect(screen.getByRole("button", { name: "Continue on gpt-5.4" })).toBeInTheDocument();
  });

  it("uses role=alert for danger tone and collapses raw details behind a disclosure (#BIT-312)", async () => {
    const user = userEvent.setup();
    render(
      <TaskRunBanner
        tone="danger"
        title="Provider authentication expired"
        message="Reconnect the provider in Settings."
        details="HTTP 401 unauthorized: token expired"
        detailsLabel="Raw error"
      />,
    );

    const banner = screen.getByRole("alert");
    expect(banner).toHaveAttribute("data-tone", "danger");
    const detailsEl = banner.querySelector("details");
    expect(detailsEl).not.toBeNull();
    expect(detailsEl).not.toHaveAttribute("open");

    await user.click(screen.getByText("Raw error"));
    expect(detailsEl).toHaveAttribute("open");
    expect(banner).toHaveTextContent("HTTP 401 unauthorized: token expired");
  });
});
