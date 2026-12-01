(function () {
  var d = document.documentElement, s = null;
  try { s = localStorage.getItem("wasla-theme"); } catch (e) {}
  var dark = s ? s === "dark" : !!(window.matchMedia && matchMedia("(prefers-color-scheme: dark)").matches);
  d.setAttribute("data-theme", dark ? "dark" : "light");
  var m = document.querySelector('meta[name="theme-color"]');
  if (m) m.setAttribute("content", dark ? "#0b1117" : "#FF6A1F");
})();
