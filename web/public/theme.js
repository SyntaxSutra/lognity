// Runs before the page is drawn, so a dark page never flashes white first.
// The customer's refund page stays light, because it sits inside somebody's shop.
(function () {
  var saved = null;
  try { saved = localStorage.getItem("theme"); } catch (e) { /* storage is blocked */ }
  var dark = saved ? saved === "dark" : matchMedia("(prefers-color-scheme: dark)").matches;
  document.documentElement.dataset.theme = dark && location.pathname.indexOf("/r/") !== 0 ? "dark" : "light";
})();
