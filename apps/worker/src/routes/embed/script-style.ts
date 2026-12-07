import {
  EMBED_BUTTON_OFFSET_PX,
  EMBED_EDGE_OFFSET_PX,
  EMBED_PANEL_WIDTH_PX,
  EMBED_VIEWPORT_RESERVE_PX,
  EMBED_Z_INDEX,
} from "./constants";

export function styleScript(): string {
  return `  var style = document.createElement("style");
  style.id = STYLE_ID;
  style.textContent = [
    ".bitig-fb { position: fixed; right: ${String(EMBED_EDGE_OFFSET_PX)}px; bottom: ${String(EMBED_EDGE_OFFSET_PX)}px; z-index: ${String(EMBED_Z_INDEX)}; font-family: system-ui, -apple-system, 'Segoe UI', sans-serif; }",
    ".bitig-fb-button { all: initial; box-sizing: border-box; cursor: pointer; padding: 10px 16px; border-radius: 999px; background: #1f2937; color: #ffffff; font: 600 14px/1 system-ui, -apple-system, 'Segoe UI', sans-serif; box-shadow: 0 4px 16px rgba(0, 0, 0, 0.2); }",
    ".bitig-fb-button:focus-visible { outline: 2px solid #2563eb; outline-offset: 2px; }",
    ".bitig-fb-panel { position: absolute; right: 0; bottom: ${String(EMBED_BUTTON_OFFSET_PX)}px; width: min(${String(EMBED_PANEL_WIDTH_PX)}px, calc(100vw - ${String(EMBED_EDGE_OFFSET_PX * 2)}px)); overflow: hidden; border-radius: 12px; background: #ffffff; box-shadow: 0 8px 32px rgba(0, 0, 0, 0.25); }",
    ".bitig-fb-header { display: flex; align-items: center; justify-content: space-between; padding: 8px 12px; border-bottom: 1px solid #e5e7eb; font: 600 13px/1.2 system-ui, -apple-system, 'Segoe UI', sans-serif; color: #111827; }",
    ".bitig-fb-close { all: initial; cursor: pointer; padding: 2px 6px; font: 600 18px/1 system-ui, sans-serif; color: #4b5563; }",
    ".bitig-fb-close:focus-visible { outline: 2px solid #2563eb; outline-offset: 2px; }",
    ".bitig-fb-frame { display: block; box-sizing: border-box; width: 100%; border: 0; max-height: calc(100vh - ${String(EMBED_VIEWPORT_RESERVE_PX)}px); background: #ffffff; }"
  ].join("\\n");
  (document.head || document.documentElement).appendChild(style);

`;
}
