import type { Context } from "hono";
import type { AppEnv } from "../index";
import {
  EMBED_CROSS_ORIGIN_RESOURCE_POLICY_HEADER,
  EMBED_RESIZE_MESSAGE_TYPE,
  EMBED_SCRIPT_CACHE_CONTROL,
  EMBED_SCRIPT_CONTENT_TYPE,
  EMBED_SCRIPT_CORP_VALUE,
  EMBED_SCRIPT_PATH,
} from "./embed/constants";
import { behaviourScript, mountScript } from "./embed/script-behaviour";
import { elementsScript } from "./embed/script-elements";
import { setupScript } from "./embed/script-setup";
import { styleScript } from "./embed/script-style";

// ---------------------------------------------------------------------------
// Embeddable Feedback widget served at GET /embed.js (#BIT-182)
//
// Usage on a host page:
//   <script src="https://<bitig-host>/embed.js" data-form="<publicId>" async></script>
//
// The script adds one floating button (and its panel) to the host page. The panel
// hosts an iframe for /f/<publicId>?embed=1, which reports its height via postMessage.
// The Bitig origin is derived from the script's own `src`, so no configuration is needed.
// ---------------------------------------------------------------------------

export { EMBED_RESIZE_MESSAGE_TYPE, EMBED_SCRIPT_PATH };

/**
 * Builds the widget script. Constants are interpolated as JSON so the script stays valid
 * whatever they hold. The widget only trusts resize messages from its own iframe (checked by
 * `event.source`) sent from the Bitig origin (checked by `event.origin`).
 */
export function buildEmbedWidgetScript(): string {
  return setupScript() + styleScript() + elementsScript() + behaviourScript() + mountScript();
}

/** Handler for GET /embed.js: serves the widget script with the cacheable JavaScript headers. */
export function serveEmbedScript(c: Context<AppEnv>): Response {
  c.header("Content-Type", EMBED_SCRIPT_CONTENT_TYPE);
  c.header("Cache-Control", EMBED_SCRIPT_CACHE_CONTROL);
  return c.body(buildEmbedWidgetScript());
}

/**
 * Lets other origins load the script. Hono's default `Cross-Origin-Resource-Policy: same-origin`
 * would block `<script src>` on host pages. Must be registered before `secureHeaders`, which sets
 * its headers after the handler, so this override is applied last.
 */
export function applyEmbedScriptResourcePolicy(c: Pick<Context<AppEnv>, "res">): void {
  c.res.headers.set(EMBED_CROSS_ORIGIN_RESOURCE_POLICY_HEADER, EMBED_SCRIPT_CORP_VALUE);
}
