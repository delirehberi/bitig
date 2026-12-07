/** Frame creation and the open and close interactions. */
export function behaviourScript(): string {
  return `  var frame = null;
  var frameHeightPx = DEFAULT_HEIGHT_PX;

  // The iframe is created on first open so the host page does not load the form until it is used.
  function ensureFrame() {
    if (frame) return;
    frame = document.createElement("iframe");
    frame.className = "bitig-fb-frame";
    frame.title = PANEL_TITLE;
    frame.src = formUrl();
    frame.style.height = frameHeightPx + "px";
    panel.appendChild(frame);
  }

  // Focus moves to the close button on open so Escape (handled on the panel) works straight away.
  function setOpen(open) {
    if (open) ensureFrame();
    panel.hidden = !open;
    button.setAttribute("aria-expanded", open ? "true" : "false");
    if (open) closeButton.focus();
  }

  button.addEventListener("click", function () {
    setOpen(panel.hidden);
  });
  closeButton.addEventListener("click", function () {
    setOpen(false);
    button.focus();
  });
  panel.addEventListener("keydown", function (event) {
    if (event.key === "Escape") {
      setOpen(false);
      button.focus();
    }
  });

`;
}

/** Resize messages from the form iframe, then mounting once the body exists. */
export function mountScript(): string {
  return `  window.addEventListener("message", function (event) {
    if (event.origin !== bitigOrigin || !frame || event.source !== frame.contentWindow) return;
    var data = event.data;
    if (!data || typeof data !== "object") return;
    if (data.type !== RESIZE_MESSAGE_TYPE || data.publicId !== publicId) return;
    if (typeof data.height !== "number" || !isFinite(data.height)) return;
    frameHeightPx = Math.min(Math.max(Math.ceil(data.height), MIN_HEIGHT_PX), MAX_HEIGHT_PX);
    frame.style.height = frameHeightPx + "px";
  });

  root.appendChild(panel);
  root.appendChild(button);

  function mount() {
    document.body.appendChild(root);
  }
  if (document.body) {
    mount();
  } else {
    document.addEventListener("DOMContentLoaded", mount);
  }
})();
`;
}
