import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const main = readFileSync(new URL("../src/main.js", import.meta.url), "utf8");
const supabase = readFileSync(new URL("../src/supabase.js", import.meta.url), "utf8");

test("an advertisement with no section is shown but cannot be tapped", () => {
  const ticker = main.slice(main.indexOf("function offerTicker()"), main.indexOf("const SVGH ="));
  assert.match(ticker, /const known = new Set\(SECTORS\.map\(\(entry\) => entry\.code\)\);/);
  assert.match(ticker, /if \(!known\.has\(m\.sector\)\) return `<span class="ad-card ticker-item"/);
  assert.match(ticker, /return `<button type="button" class="ad-card ticker-item"/);
});

test("the offer click never enters the sector view without a real section", () => {
  const at = main.indexOf('action === "sector" || action === "offer"');
  const handler = main.slice(at, at + 900);
  assert.match(handler, /if \(!SECTORS\.some\(\(entry\) => entry\.code === code\)\)/);
  assert.match(handler, /showToast\(stripPictographs\(offer\?\.text \|\| "الإعلان مش مربوط بقسم\."\), "info"\);/);
  assert.match(handler, /return;/);
});

test("a seller link opens the merchant store when the slug is known", () => {
  assert.match(main, /const sellerSlug = String\(state\.storeDir\?\.\[String\(p\.merchant_id\)\] \|\| ""\);/);
  assert.match(main, /data-action="open-store" data-slug="\$\{escapeHTML\(sellerSlug\)\}"/);
  assert.match(main, /action === "open-store"/);
  assert.match(main, /await loadStore\(slug\);/);
  assert.match(supabase, /async getStoreDirectory\(\)/);
});

test("the seller filter falls back to a contains match before calling the shelf empty", () => {
  const at = supabase.indexOf("async getSellerProductIds(");
  const fn = supabase.slice(at, at + 1100);
  assert.match(fn, /const exact = await ids\(`eq\.\$\{name\}`\);/);
  assert.match(fn, /if \(exact\.length\) return exact;/);
  assert.match(fn, /ilike\.\*/);
});

test("a guest reaches their cart without a login wall", () => {
  assert.match(main, /if \(!state\.user\?\.id\) ensureProducts\(\)\.then\(\(\) => \{ restoreCarts\(\); renderIfIdle\(\); \}\)/);
  const at = main.indexOf("async function refreshMyOrders()");
  const fn = main.slice(at, at + 700);
  assert.match(fn, /if \(!state\.user\?\.id\) \{/);
  assert.doesNotMatch(fn.slice(0, 400), /openAuth\("login"\)/);
  assert.match(main, /\$\{CART_CATEGORIES\.map\(\(category\) => cartBar\(category\)\)\.join\(""\)\}/);
});

test("a visitor's «طلباتي» button and tab open the cart screen", () => {
  const at = main.indexOf('} else if (action === "orders" || action === "open-cart" || action === "reload-orders") {');
  assert.ok(at > 0, "the orders action branch exists");
  const handler = main.slice(at, at + 1400);
  // A visitor with no account is sent to the orders screen, the same screen /orders serves them.
  assert.match(handler, /if \(\(action === "orders" \|\| action === "open-cart"\) && \(!state\.user \|\| state\.profile\?\.role === "customer"\)\) state\.view = "orders";/);
  // The customer path renders inside refreshMyOrders; the visitor path must still paint.
  assert.match(handler, /if \(!state\.user\) render\(\);/);
  // Both entry points use the same action.
  assert.match(main, /class="hm-cta hm-cta-secondary" data-action="orders"/);
  assert.match(main, /tab\("orders", "طلباتي", "orders"/);
  // The visitor screen shows their cart, not an empty shell.
  const view = main.slice(main.indexOf("function ordersView()"), main.indexOf("function ordersView()") + 900);
  assert.match(view, /if \(!state\.user\) \{/);
  assert.match(view, /\$\{pendingCartsOverview\(\)\}/);
});
