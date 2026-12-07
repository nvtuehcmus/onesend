import "./fonts.css";
import "./styles.css";

import { StrictMode } from "react";
import { createRoot, hydrateRoot } from "react-dom/client";

import { App } from "./app";
import { startAnalytics } from "./lib/analytics";
import { getLocale, savedLocale } from "./lib/i18n";
import { followPass, refreshPass, resumePendingOrder } from "./lib/pass";
import { pathInLocale } from "./lib/router";
import { registerDownloadWorker } from "./lib/sinks";

// A visitor who chose a language reads the public pages in it: from the
// address of another language, move to the page's address in theirs.
const chosen = savedLocale();
if (chosen) {
  const moved = pathInLocale(location.pathname, chosen);
  if (moved && moved !== location.pathname) {
    history.replaceState(null, "", `${moved}${location.search}${location.hash}`);
  }
}

const html = document.documentElement;
html.lang = getLocale();
// Before the app renders, so that no move inside it happens unwatched (src/lib/analytics.ts).
startAnalytics();
void registerDownloadWorker();
// The key first, so that a transfer that arrived while no page was open makes
// its key active here in place of the one this browser held.
void refreshPass().then(resumePendingOrder);
followPass();

const root = document.getElementById("root")!;
const app = (
  <StrictMode>
    <App />
  </StrictMode>
);
// The build renders the public pages to HTML (src/prerender.tsx). Where the
// HTML is this very page, the app takes it over as it stands. Anywhere else
// (a session, or a page read in the other language) the server sent another
// page's HTML, which public/boot.js has kept hidden: it is replaced.
if (html.dataset.prerendered === location.pathname) {
  hydrateRoot(root, app);
} else {
  root.replaceChildren();
  createRoot(root).render(app);
}
html.removeAttribute("data-shell");
