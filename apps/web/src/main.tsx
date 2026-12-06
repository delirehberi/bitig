import "@fontsource-variable/plus-jakarta-sans";
import "@fontsource-variable/atkinson-hyperlegible-next";
import "@fontsource-variable/jetbrains-mono";
import "./index.css";

import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { App } from "./App";
import { initAnalytics } from "./services/analytics";

const rootElement = document.getElementById("root");
if (!rootElement) {
  throw new Error("bitig: #root element missing from index.html");
}

initAnalytics();

createRoot(rootElement).render(
  <StrictMode>
    <App />
  </StrictMode>,
);

