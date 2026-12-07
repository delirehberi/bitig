/**
 * Returns a listed link only when it is an absolute http(s) URL. `t3_thread_list` returns
 * `t3-thread://` links, which are not web links, so they must never replace a run's stored web link (#BIT-219).
 */
export function httpLinkOrUndefined(rawLink: string | undefined): string | undefined {
  if (!rawLink) return undefined;
  const trimmed = rawLink.trim().replace(/^<|>$/g, "").trim();
  if (trimmed.length === 0) return undefined;
  try {
    const { protocol } = new URL(trimmed);
    return protocol === "https:" || protocol === "http:" ? trimmed : undefined;
  } catch {
    // Not an absolute URL, so it cannot be opened as a web link.
    return undefined;
  }
}

/**
 * Web-link template for a host, taken from a run's stored launch link: `<origin>/<environmentId>/<threadId>`
 * (#BIT-219). Returns undefined when the link is not http(s) or has no environment segment.
 */
export function hostWebLinkTemplate(
  storedLink: string | undefined,
): { origin: string; environmentId: string } | undefined {
  const httpLink = httpLinkOrUndefined(storedLink);
  if (!httpLink) return undefined;
  const url = new URL(httpLink);
  const [environmentId] = url.pathname.split("/").filter((segment) => segment.length > 0);
  return environmentId ? { origin: url.origin, environmentId } : undefined;
}

/**
 * Web link for an untracked thread, built the same way as a launch link (#BIT-219). Untracked threads
 * have no stored link, so the template comes from a run launched on the same host.
 */
export function untrackedThreadWebLink(
  template: { origin: string; environmentId: string } | undefined,
  threadId: string,
): string | undefined {
  if (!template) return undefined;
  return `${template.origin}/${template.environmentId}/${encodeURIComponent(threadId)}`;
}
