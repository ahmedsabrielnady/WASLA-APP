// The first paint waits only for styles-critical.css. Everything else arrives right after the
// document parses, in the same order it had in the single stylesheet, so no rule flips its winner.
(function () {
  var link = document.createElement("link");
  link.rel = "stylesheet";
  link.href = "/styles-rest.css";
  document.head.appendChild(link);
})();
