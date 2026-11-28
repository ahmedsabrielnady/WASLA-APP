import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const src = readFileSync(new URL("../src/tabs.js", import.meta.url), "utf8");
const main = readFileSync(new URL("../src/main.js", import.meta.url), "utf8");
test("tabs apply only to operations and provider pages and use the tab action", () => {
  assert.match(src, /TAB_MIN_SECTIONS = 4/);
  assert.match(main, /state\.view === "operations" \|\| state\.view === "provider"\) applySectionTabs/);
  assert.match(main, /action === "page-tab"/);
});
test("progress plan is founder-only", () => {
  assert.match(main, /function canSeeRoadmap\(\) \{\s*return state\.profile\?\.role === "admin";/);
});
