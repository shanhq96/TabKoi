// Loaded synchronously in <head> so the saved theme applies before first paint (no flash).
// "auto" = no data-theme attribute -> daisyUI follows the OS light/dark setting.
(function () {
  var t = localStorage.getItem("kb-theme") || "auto";
  if (t === "auto") document.documentElement.removeAttribute("data-theme");
  else document.documentElement.setAttribute("data-theme", t);
  if (localStorage.getItem("kb-nav-collapsed")) document.documentElement.classList.add("nav-collapsed");
  var nw = localStorage.getItem("kb-nav-w"), tw = localStorage.getItem("kb-tabs-w");
  if (nw) document.documentElement.style.setProperty("--nav-open", nw + "px");
  if (tw) document.documentElement.style.setProperty("--tabs-w", tw + "px");
})();
