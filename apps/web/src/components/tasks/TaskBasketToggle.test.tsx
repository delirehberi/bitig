import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it } from "vitest";
import { MemoryStorage, NOTIFY_PROJECT, notifyTask } from "../../test/notification-fixtures";
import { TaskBasketProvider } from "../../domain/task-basket-context";
import { TASK_BASKET_STORAGE_KEY } from "../../domain/task-basket";
import { TaskBasketToggle } from "./TaskBasketToggle";

const TASK = notifyTask(12);
const CODE = "ALP-12";

describe("TaskBasketToggle", () => {
  let storage: MemoryStorage;

  beforeEach(() => {
    storage = MemoryStorage.install();
  });

  it("adds the task's code to the basket and reflects the selection", async () => {
    const user = userEvent.setup();
    render(
      <TaskBasketProvider enabled>
        <TaskBasketToggle task={TASK} project={NOTIFY_PROJECT} />
      </TaskBasketProvider>,
    );

    const checkbox = screen.getByRole("checkbox", { name: `Add ${CODE} to the basket` });
    expect(checkbox).not.toBeChecked();

    await user.click(checkbox);

    expect(checkbox).toBeChecked();
    expect(storage.getItem(TASK_BASKET_STORAGE_KEY)).toBe(JSON.stringify([CODE]));
  });

  it("starts checked when the task is already in a saved basket", () => {
    storage.setItem(TASK_BASKET_STORAGE_KEY, JSON.stringify([CODE]));
    render(
      <TaskBasketProvider enabled>
        <TaskBasketToggle task={TASK} project={NOTIFY_PROJECT} />
      </TaskBasketProvider>,
    );
    expect(screen.getByRole("checkbox", { name: `Add ${CODE} to the basket` })).toBeChecked();
  });

  it("renders nothing outside a basket provider", () => {
    const { container } = render(<TaskBasketToggle task={TASK} project={NOTIFY_PROJECT} />);
    expect(container.childElementCount).toBe(0);
  });
});
