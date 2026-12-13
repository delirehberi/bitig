import { T3_PERMISSION_REQUIRED_MESSAGE, T3_REQUEST_UNKNOWN_MESSAGE } from "@bitig/core";

interface T3PermissionNoticeProps {
  readonly link: string | undefined;
  /** Bitig does not know what the thread waits on, so it must not call it a permission. */
  readonly isUnknown: boolean;
}

export function T3PermissionNotice({ link, isUnknown }: T3PermissionNoticeProps) {
  const safeLink =
    link && URL.canParse(link) && ["http:", "https:"].includes(new URL(link).protocol) ? link : undefined;
  return (
    <div role="status" className="rounded-md border border-danger/30 bg-danger-soft px-2.5 py-1.5 text-xs text-danger">
      <p className="m-0">{isUnknown ? T3_REQUEST_UNKNOWN_MESSAGE : T3_PERMISSION_REQUIRED_MESSAGE}</p>
      {safeLink ? (
        <a href={safeLink} target="_blank" rel="noopener noreferrer" className="font-semibold underline">
          Answer in T3
        </a>
      ) : (
        <p className="m-0">Open this thread on its T3 host to answer.</p>
      )}
    </div>
  );
}
