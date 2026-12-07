import { useTaskBasket } from "../../domain/task-basket";
import { hrefFor, navigate } from "../../routing/router";

interface BasketCodeChipProps {
  readonly code: string;
  readonly onRemove: () => void;
}

function BasketCodeChip({ code, onRemove }: BasketCodeChipProps) {
  return (
    <li className="flex items-center gap-1 rounded-md border border-rule bg-paper-2 py-0.5 pr-1 pl-2 font-mono text-xs text-ink">
      {code}
      <button
        type="button"
        aria-label={`Remove ${code} from the basket`}
        onClick={onRemove}
        className="rounded px-1 text-ink-3 hover:text-ink focus-visible:outline-focus"
      >
        {"\u00d7"}
      </button>
    </li>
  );
}

/**
 * Bar listing the ticket codes in the basket (#BIT-351). "Plan queue" opens the queue's plan
 * prompt, which takes the basket's codes. Renders nothing while the basket is empty.
 */
export function TaskBasketBar() {
  const basket = useTaskBasket();
  if (basket === undefined || basket.codes.length === 0) return null;
  const count = basket.codes.length;

  return (
    <section
      aria-label="Task basket"
      className="fixed inset-x-0 bottom-0 z-40 flex flex-wrap items-center gap-3 border-t border-rule bg-paper px-5 py-3 shadow-md md:px-10"
    >
      <p className="m-0 font-display text-sm font-semibold text-ink">
        Basket {"\u00b7"} {count} {count === 1 ? "task" : "tasks"}
      </p>
      <ul className="m-0 flex min-w-0 flex-1 list-none flex-wrap gap-2 p-0">
        {basket.codes.map((code) => (
          <BasketCodeChip
            key={code}
            code={code}
            onRemove={() => {
              basket.toggle(code);
            }}
          />
        ))}
      </ul>
      <button
        type="button"
        onClick={() => {
          basket.clear();
        }}
        className="rounded-md px-2 py-1 text-sm text-ink-2 hover:text-ink focus-visible:outline-focus"
      >
        Clear
      </button>
      <button
        type="button"
        onClick={() => {
          navigate(hrefFor({ name: "queue", focusPrompt: true }));
        }}
        className="rounded-md bg-accent px-3 py-1.5 text-sm font-semibold text-paper hover:opacity-90 focus-visible:outline-focus"
      >
        Plan queue
      </button>
    </section>
  );
}
