import { act, render, screen } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";
import { MemoryStorage } from "../test/notification-fixtures";
import { TASK_BASKET_STORAGE_KEY } from "./task-basket";
import { TaskBasketProvider } from "./task-basket-context";
import { useTaskBasket } from "./task-basket";

function BasketProbe() {
  const basket = useTaskBasket();
  if (basket === undefined) return <p>no basket</p>;
  return (
    <>
      <p data-testid="codes">{basket.codes.join(",")}</p>
      <button
        type="button"
        onClick={() => {
          basket.toggle("BIT-9");
        }}
      >
        toggle
      </button>
    </>
  );
}

describe("TaskBasketProvider", () => {
  let storage: MemoryStorage;

  beforeEach(() => {
    storage = MemoryStorage.install();
  });

  it("restores the basket saved by an earlier visit", () => {
    storage.setItem(TASK_BASKET_STORAGE_KEY, JSON.stringify(["BIT-1", "BIT-2"]));
    render(
      <TaskBasketProvider enabled>
        <BasketProbe />
      </TaskBasketProvider>,
    );
    expect(screen.getByTestId("codes").textContent).toBe("BIT-1,BIT-2");
  });

  it("saves every change so it survives a reload", () => {
    render(
      <TaskBasketProvider enabled>
        <BasketProbe />
      </TaskBasketProvider>,
    );
    act(() => {
      screen.getByRole("button", { name: "toggle" }).click();
    });
    expect(screen.getByTestId("codes").textContent).toBe("BIT-9");
    expect(storage.getItem(TASK_BASKET_STORAGE_KEY)).toBe(JSON.stringify(["BIT-9"]));
  });

  it("reports no basket outside a provider", () => {
    render(<BasketProbe />);
    expect(screen.getByText("no basket")).toBeTruthy();
  });
});
