// Runs before the page is first drawn. The build renders the public pages to
// HTML, and the server sends the start page's HTML for every other address
// (a session's, for one). When the HTML is not the page the app is about to
// show (another address, or a page the visitor reads in the other language),
// it is hidden until the app has drawn the right one, so it never flashes.
// See src/main.tsx. A file of its own, because the page's policy allows no inline script.
(function () {
  const html = document.documentElement;
  let shown = html.getAttribute("data-prerendered") === location.pathname;
  try {
    const chosen = localStorage.getItem("onesend.locale");
    if ((chosen === "en" || chosen === "vi") && chosen !== html.lang) shown = false;
  } catch {
    // Storage is blocked: the address alone decides the language.
  }
  if (!shown) html.setAttribute("data-shell", "");
})();
