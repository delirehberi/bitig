import type { DocsManifest, DocsVersionInfo } from "virtual:bitig-docs-manifest";
import { Link } from "../routing/Link";
import { findDocsVersion, versionTargetHref } from "./docs-navigation";

/** Shown on archived major versions, pointing readers at the same page in the latest version. */
export function DocsArchivedBanner({
  manifest,
  version,
  currentSlug,
}: {
  readonly manifest: DocsManifest;
  readonly version: DocsVersionInfo;
  readonly currentSlug: string;
}) {
  const latest = findDocsVersion(manifest, manifest.latest);
  const { href } = versionTargetHref(manifest, manifest.latest, currentSlug);
  return (
    <div role="note" className="border-b border-rule bg-paper-2 px-4 py-2 text-center text-xs text-ink-2 md:px-6">
      You are reading archived {version.label} documentation.{" "}
      <Link href={href} className="font-semibold text-ink underline underline-offset-2">
        Read the latest {latest?.label ?? manifest.latest} docs
      </Link>
    </div>
  );
}
