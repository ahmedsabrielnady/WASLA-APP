import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseRoute, routeForState } from "../src/router.js";

test("a sector link parses into the sector screen with its search term", () => {
  assert.deepEqual(parseRoute("/sector/market", ""), { view: "sector", sector: "market", search: "" });
  assert.deepEqual(parseRoute("/sector/market", "?q=%D9%84%D8%A8%D9%86"), { view: "sector", sector: "market", search: "لبن" });
});

test("unknown paths open the not-found screen, never the home screen under a wrong address", () => {
  assert.deepEqual(parseRoute("/", ""), { view: "home" });
  assert.deepEqual(parseRoute("/nope/deeper", ""), { view: "notfound" });
  assert.deepEqual(parseRoute("/sector/", ""), { view: "notfound" });
  assert.deepEqual(parseRoute("/sector/market/extra", ""), { view: "notfound" });
});

test("admin views stay on their query route", () => {
  assert.deepEqual(parseRoute("/", "?view=operations"), { view: "operations" });
  assert.equal(routeForState({ view: "operations" }), "/?view=operations");
  assert.deepEqual(parseRoute("/", "?view=not-a-view"), { view: "home" });
});

test("state maps back to the same address it was parsed from", () => {
  assert.equal(routeForState({ view: "home" }), "/");
  assert.equal(routeForState({ view: "sector", activeSector: "market", search: "" }), "/sector/market");
  assert.equal(routeForState({ view: "sector", activeSector: "market", search: "لبن" }), "/sector/market?q=%D9%84%D8%A8%D9%86");
  assert.equal(routeForState({ view: "orders" }), "/orders");
  assert.equal(routeForState({ view: "sector", activeSector: "" }), "/");
});

test("every customer screen has a server fallback so a cold load opens it", () => {
  const rules = readFileSync(new URL("../_redirects", import.meta.url), "utf8");
  assert.match(rules, /^\/sector\/\*\s+\/index\.html\s+200$/m);
  assert.match(rules, /^\/orders\/\*\s+\/index\.html\s+200$/m);
  assert.match(rules, /^\/support\/\*\s+\/index\.html\s+200$/m);
  // The bare paths rewrite to the slashed form: rewriting them straight to /index.html makes Pages redirect to "/".
  assert.match(rules, /^\/orders\s+\/orders\/\s+200$/m);
  assert.match(rules, /^\/support\s+\/support\/\s+200$/m);
});
