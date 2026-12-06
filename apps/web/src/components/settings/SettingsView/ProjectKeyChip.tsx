export function ProjectKeyChip({ projectKey }: { readonly projectKey: string }) {
  return (
    <span className="ml-2 rounded-xs bg-paper-2 px-1.5 py-0.5 font-mono text-2xs text-ink-3">
      {projectKey}
    </span>
  );
}
