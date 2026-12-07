export function elementsScript(): string {
  return `  var root = document.createElement("div");
  root.id = ROOT_ID;
  root.className = "bitig-fb";

  var panel = document.createElement("div");
  panel.id = PANEL_ID;
  panel.className = "bitig-fb-panel";
  panel.setAttribute("role", "dialog");
  panel.setAttribute("aria-label", PANEL_TITLE);
  panel.hidden = true;

  var header = document.createElement("div");
  header.className = "bitig-fb-header";
  var heading = document.createElement("span");
  heading.textContent = PANEL_TITLE;
  var closeButton = document.createElement("button");
  closeButton.type = "button";
  closeButton.className = "bitig-fb-close";
  closeButton.setAttribute("aria-label", "Close feedback");
  closeButton.textContent = "\\u00d7";
  header.appendChild(heading);
  header.appendChild(closeButton);
  panel.appendChild(header);

  var button = document.createElement("button");
  button.type = "button";
  button.className = "bitig-fb-button";
  button.textContent = LABEL;
  button.setAttribute("aria-expanded", "false");
  button.setAttribute("aria-controls", PANEL_ID);

`;
}
