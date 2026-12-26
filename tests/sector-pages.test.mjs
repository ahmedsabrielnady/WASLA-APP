import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
const main = readFileSync(new URL("../src/main.js", import.meta.url), "utf8");

test("tapping a section opens its own page instead of scrolling the home page", () => {
  const handler = main.slice(main.indexOf('action === "sector"'), main.indexOf('action === "sector"') + 1800);
  assert.match(handler, /openSectorPage\(code\)/);
  assert.doesNotMatch(handler, /scrollIntoView/);
  assert.match(main, /state\.view === "sector" \? sectorView\(\)/);
});

test("every non-order section has its own panels on its page", () => {
  const panels = main.slice(main.indexOf("function sectorPanels"), main.indexOf("function sectorView"));
  for (const code of ["clinic", "nursing", "food", "market", "education", "delivery"]) assert.match(panels, new RegExp(`case "${code}"`));
});

test("order sections list only their own services", () => {
  assert.match(main, /function serviceCards\(onlySector = null\)/);
  // Same rule, written as a positive filter: with no section chosen every service is listed.
  assert.match(main, /\.filter\(\(item\) => !onlySector \|\| item\.sector === onlySector\)/);
  assert.match(main, /serviceCards\(sector\.code\)/);
});

test("section pages have a way back and a deliberate coming-soon state", () => {
  const view = main.slice(main.indexOf("function sectorView"), main.indexOf("function orderTrackingPanel"));
  assert.match(view, /data-action="home"/);
  // Every section stays visible: one with no supply keeps its header and groups. A closed section says
  // «قريبًا»; an open one with nothing in it says what is missing and invites the provider (27 Dec).
  assert.match(view, /comingSoon \? soonSectorBody\(sector\)/);
  assert.match(view, /: emptySectorPanel\(sector\)/);
  const empty = main.slice(main.indexOf("function emptySectorPanel"), main.indexOf("function soonSectorBody"));
  assert.match(empty, /data-action="provider-apply"/);
  assert.doesNotMatch(view, /مفتوح، ومستنيين أول مقدم خدمة/);
});

test("an order section with no services stays open and invites the provider", () => {
  const cards = main.slice(main.indexOf("function serviceCards"), main.indexOf("function sectorView"));
  // 27 Dec: an open section with nothing orderable says it is open and asks for the provider, not «قريبًا».
  assert.match(cards, /openServicesPanel\(pendingNames\)/);
  assert.match(cards, /emptySectorPanel\(\{ code: onlySector \|\| "" \}\)/);
  assert.doesNotMatch(cards, /404/);
});

test("a shelf group with no products shows «قريبًا» in place of the list", () => {
  const start = main.indexOf("function storePanel");
  const panel = main.slice(start, main.indexOf("\nfunction ", start + 10));
  assert.match(panel, /soonState\("group"/);
  // An empty shelf is an open section with nothing on it: it invites the merchant instead of «قريبًا».
  assert.match(panel, /emptySectorPanel\(\{ code: sectorKey \}\)/);
  // The shelf keeps its tiles and its header even when it has nothing on it yet.
  assert.doesNotMatch(panel, /if \(!all\.length && !ss\) return ""/);
});

test("a service section with several unavailable services names each one on its own line", () => {
  const fn = main.slice(main.indexOf("function soonState"), main.indexOf("function soonSectorBody"));
  assert.match(fn, /Array\.isArray\(label\)/);
  assert.match(fn, /class="soon-list"/);
  assert.match(main, /openServicesPanel\(pendingNames\)/);
  assert.match(main, /function openServicesPanel\(names\)/);
  // A service the customer can order must never be named as coming soon.
  assert.match(main, /item\.public_orderable !== true/);
});

test("service supply comes from the database and falls back to the publish flag", () => {
  const api = readFileSync(new URL("../src/supabase.js", import.meta.url), "utf8");
  const fn = api.slice(api.indexOf("async getServiceSupply"), api.indexOf("async locatePoint"));
  assert.match(fn, /rest\/v1\/rpc\/service_supply/);
  assert.match(fn, /token: null/);
  assert.match(fn, /catch \{ return null; \}/);
  assert.match(main, /state\.serviceSupply = supplyResult\.status === "fulfilled"/);
  // Without the function the publish flag still decides, so a backend that lacks it keeps working.
  assert.match(main, /supply \? supply\.get\(Number\(item\.id\)\) !== true \|\| item\.public_orderable !== true : item\.public_orderable !== true/);
});

test("a service nobody can deliver is never offered as a card", () => {
  const cards = main.slice(main.indexOf("function serviceCards"), main.indexOf("function sectorView"));
  const pool = cards.slice(cards.indexOf("const pool ="), cards.indexOf("const serviceFields"));
  assert.match(pool, /filterOrderableServices\(state\.services\)/);
  assert.match(pool, /\.filter\(\(item\) => !waiting\(item\)\)/);
});
