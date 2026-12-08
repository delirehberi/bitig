import { useLocationHref } from "../routing/router";
import { VERSION_FALLBACK_NOTICE_PARAM, VERSION_FALLBACK_NOTICE_VALUE } from "./docs-navigation";

/** Explains a version switch that could not keep the reader's page; the switcher sets the query parameter. */
export function DocsFallbackNotice({
  pageTitle,
  versionLabel,
}: {
  readonly pageTitle: string;
  readonly versionLabel: string;
}) {
  const params = new URL(useLocationHref(), "http://bitig.local").searchParams;
  if (params.get(VERSION_FALLBACK_NOTICE_PARAM) !== VERSION_FALLBACK_NOTICE_VALUE) return null;
  return (
    <p role="status" className="border-b border-rule bg-paper-2 px-4 py-2 text-center text-xs text-ink-2 md:px-6">
      {pageTitle} is not in {versionLabel}, so this is that version&apos;s overview.
    </p>
  );
}
