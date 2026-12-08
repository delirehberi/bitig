import type { ReactNode } from "react";
import { Link } from "../../routing/Link";

/*
 * Inline Markdown subset: `code`, **bold**, and [label](href). Anything else stays plain text, so the
 * renderer never needs raw HTML. Only absolute http(s), in-app paths, and hash anchors become links.
 */
const INLINE_TOKEN_PATTERN = /(`[^`\n]+`|\*\*[^*\n]+\*\*|\[[^\]\n]+\]\([^)\s]+\))/;
const CODE_TOKEN_PATTERN = /^`([^`]+)`$/;
const BOLD_TOKEN_PATTERN = /^\*\*([^*]+)\*\*$/;
const LINK_TOKEN_PATTERN = /^\[([^\]]+)\]\(([^)\s]+)\)$/;
const EXTERNAL_HREF_PATTERN = /^https?:\/\//;
const IN_APP_HREF_PREFIX = "/";
const HASH_HREF_PREFIX = "#";

function renderLink(label: string, href: string, key: number): ReactNode {
  if (href.startsWith(IN_APP_HREF_PREFIX)) {
    return (
      <Link key={key} href={href} className="text-accent-ink underline underline-offset-2">
        {label}
      </Link>
    );
  }
  if (href.startsWith(HASH_HREF_PREFIX) || EXTERNAL_HREF_PATTERN.test(href)) {
    const external = EXTERNAL_HREF_PATTERN.test(href);
    return (
      <a
        key={key}
        href={href}
        {...(external ? { target: "_blank", rel: "noopener noreferrer" } : {})}
        className="text-accent-ink underline underline-offset-2"
      >
        {label}
      </a>
    );
  }
  return label;
}

function renderToken(token: string, key: number): ReactNode {
  const code = CODE_TOKEN_PATTERN.exec(token);
  if (code) {
    return (
      <code key={key} className="rounded-sm bg-paper-3 px-1 py-px font-mono text-[0.9em] text-ink">
        {code[1]}
      </code>
    );
  }
  const bold = BOLD_TOKEN_PATTERN.exec(token);
  if (bold) {
    return (
      <strong key={key} className="font-semibold text-ink">
        {bold[1]}
      </strong>
    );
  }
  const link = LINK_TOKEN_PATTERN.exec(token);
  return link ? renderLink(link[1] ?? "", link[2] ?? "", key) : token;
}

/** Renders an inline Markdown string as React nodes; `split` with a capture group puts tokens at odd indexes. */
export function renderInline(text: string): ReactNode[] {
  return text.split(INLINE_TOKEN_PATTERN).map((part, index) => {
    if (index % 2 === 0) return part;
    return renderToken(part, index);
  });
}
