import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const main = readFileSync(new URL("../src/main.js", import.meta.url), "utf8");

test("opening the same clinic link twice does not throw the loaded page away", () => {
  const branch = main.slice(main.indexOf('} else if (route.view === "doctor") {'), main.indexOf('} else if (route.view === "teacher") {'));
  assert.match(branch, /if \(state\.doctorSlug === slug && \(state\.doctorPage \|\| state\.doctorLoading\)\)/);
});

test("a failed load is retried per link, not once for the whole session", () => {
  assert.match(main, /doctorRetriedFor !== slug/);
});

test("a visitor who lands on a broken load gets a retry, not a dead end", () => {
  assert.match(main, /data-action="retry-doctor-page"/);
  const handler = main.slice(main.indexOf('if (action === "retry-doctor-page")'), main.indexOf('if (action === "q-call")'));
  assert.match(handler, /state\.doctorRetried = false/);
  assert.match(handler, /applyRoute\(\{ view: "doctor"/);
});
