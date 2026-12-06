import { taskCode, type Project, type Task } from "@bitig/core";
import { useTaskBasket } from "../../domain/task-basket";

/**
 * Checkbox that adds the task's ticket code to the basket (#BIT-351). Renders nothing outside a
 * basket provider and for tasks without a code, since the queue plans by code.
 */
export function TaskBasketToggle({ task, project }: { readonly task: Task; readonly project: Project | undefined }) {
  const basket = useTaskBasket();
  const code = taskCode(task, project);
  if (basket === undefined || code === undefined) return null;
  return (
    <input
      type="checkbox"
      checked={basket.codes.includes(code)}
      onChange={() => {
        basket.toggle(code);
      }}
      aria-label={`Add ${code} to the basket`}
      title="Add to basket"
      className="size-4 accent-accent focus-visible:outline-focus"
    />
  );
}
