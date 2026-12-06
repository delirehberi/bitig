import { AlertTriangle, CheckCircle2 } from "lucide-react";

export function SuccessBanner({ message }: { readonly message: string }) {
  return (
    <div
      role="status"
      className="flex items-center gap-2 rounded-md border border-accent/30 bg-accent-soft px-4 py-3 text-sm font-medium text-accent-ink"
    >
      <CheckCircle2 size={16} aria-hidden="true" />
      <span>{message}</span>
    </div>
  );
}

export function ErrorAlert({ message }: { readonly message: string }) {
  return (
    <div
      role="alert"
      className="flex items-center gap-2 rounded-md border border-danger/30 bg-danger-soft px-4 py-3 text-sm font-medium text-danger"
    >
      <AlertTriangle size={16} aria-hidden="true" />
      <span>{message}</span>
    </div>
  );
}
