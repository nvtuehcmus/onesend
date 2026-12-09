import "../shared/fonts.css";
import "../shared/styles.css";

import { StrictMode } from "react";
import { createRoot, hydrateRoot } from "react-dom/client";

import { registerDownloadWorker } from "../modules/download";
import { startAnalytics } from "../shared/lib/analytics";
import { getLocale, savedLocale } from "../shared/lib/i18n";
import { followPass, refreshPass, resumePendingOrder } from "../shared/lib/pass";
import { pathInLocale } from "../shared/lib/router";
import { App } from "./app";

const chosen = savedLocale();
if (chosen) {
  const moved = pathInLocale(location.pathname, chosen);
  if (moved && moved !== location.pathname) {
    history.replaceState(null, "", `${moved}${location.search}${location.hash}`);
  }
}

const html = document.documentElement;
html.lang = getLocale();
startAnalytics();
void registerDownloadWorker();
void refreshPass().then(resumePendingOrder);
followPass();

const root = document.getElementById("root")!;
const app = (
  <StrictMode>
    <App />
  </StrictMode>
);
if (html.dataset.prerendered === location.pathname) {
  hydrateRoot(root, app);
} else {
  root.replaceChildren();
  createRoot(root).render(app);
}
html.removeAttribute("data-shell");
