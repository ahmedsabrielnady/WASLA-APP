import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const main = readFileSync(new URL("../src/main.js", import.meta.url), "utf8");

// The clinic action handlers moved to their own module; the wiring still has to exist somewhere.
const clinicActions = readFileSync(new URL("../src/views/clinic-actions.js", import.meta.url), "utf8");
const app = main + clinicActions;

test("opening the same clinic link twice does not throw the loaded page away", () => {
  const branch = main.slice(main.indexOf('} else if (route.view === "doctor") {'), main.indexOf('} else if (route.view === "teacher") {'));
  assert.match(branch, /if \(state\.doctorSlug === slug && state\.doctorPage\)/);
});

test("a lost read is retried, and the visitor sees loading, not «مش موجودة»", () => {
  const branch = main.slice(main.indexOf('} else if (route.view === "doctor") {'), main.indexOf('} else if (route.view === "teacher") {'));
  assert.match(branch, /Date\.now\(\) - startedAt < 10000/);
  assert.match(branch, /setTimeout\(attempt/);
  assert.match(main, /state\.doctorLoading \|\| \(Date\.now\(\) - \(state\.doctorStartedAt \|\| 0\) < 10000\)/);
});

test("a visitor who lands on a broken load gets a retry, not a dead end", () => {
  assert.match(app, /data-action="retry-doctor-page"/);
  const handler = app.slice(app.indexOf('if (action === "retry-doctor-page")'), main.indexOf('if (action === "q-call")'));
  assert.match(handler, /state\.doctorTries = 0/);
  assert.match(handler, /applyRoute\(\{ view: "doctor"/);
});

test("a clinic screen with no link in hand yet shows loading, never «مش موجودة»", () => {
  const view = main.slice(main.indexOf("function doctorPageView()"), main.indexOf("function clinicSlotLabel"));
  assert.match(main, /if \(!state\.doctorSlug \|\| state\.doctorLoading \|\|/);
  assert.doesNotMatch(view, /__doc404/);
});
