(function () {
  const html = document.documentElement;
  let shown = html.getAttribute("data-prerendered") === location.pathname;
  try {
    const chosen = localStorage.getItem("onesend.locale");
    if ((chosen === "en" || chosen === "vi") && chosen !== html.lang) shown = false;
  } catch {}
  if (!shown) html.setAttribute("data-shell", "");
})();
