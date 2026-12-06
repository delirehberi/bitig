import { render, screen } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { beforeEach, describe, expect, it } from "vitest";
import { TaskBasketProvider } from "../../domain/task-basket-context";
import { TASK_BASKET_STORAGE_KEY } from "../../domain/task-basket";
import { MemoryStorage } from "../../test/notification-fixtures";
import { TaskBasketBar } from "./TaskBasketBar";

function renderBar() {
  return render(
    <TaskBasketProvider enabled>
      <TaskBasketBar />
    </TaskBasketProvider>,
  );
}

describe("TaskBasketBar", () => {
  let storage: MemoryStorage;

  beforeEach(() => {
    storage = MemoryStorage.install();
  });

  it("stays hidden while the basket is empty", () => {
    renderBar();
    expect(screen.queryByRole("region", { name: "Task basket" })).toBeNull();
  });

  it("lists the basket's codes and removes or clears them", async () => {
    const user = userEvent.setup();
    storage.setItem(TASK_BASKET_STORAGE_KEY, JSON.stringify(["BIT-1", "BIT-2"]));
    renderBar();

    expect(screen.getByText("Basket · 2 tasks")).toBeTruthy();
    await user.click(screen.getByRole("button", { name: "Remove BIT-1 from the basket" }));
    expect(screen.getByText("Basket · 1 task")).toBeTruthy();
    expect(screen.queryByText("BIT-1")).toBeNull();

    await user.click(screen.getByRole("button", { name: "Clear" }));
    expect(screen.queryByRole("region", { name: "Task basket" })).toBeNull();
    expect(storage.getItem(TASK_BASKET_STORAGE_KEY)).toBe("[]");
  });

  it("opens the queue's plan prompt when planning the basket", async () => {
    const user = userEvent.setup();
    storage.setItem(TASK_BASKET_STORAGE_KEY, JSON.stringify(["BIT-1"]));
    window.history.replaceState(null, "", "/tasks");
    renderBar();

    await user.click(screen.getByRole("button", { name: "Plan queue" }));

    expect(window.location.pathname).toBe("/queue");
    expect(window.location.search).toBe("?new=1");
  });
});
