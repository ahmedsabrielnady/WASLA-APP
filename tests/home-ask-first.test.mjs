import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const main = readFileSync(new URL("../src/main.js", import.meta.url), "utf8");
const custom = readFileSync(new URL("../src/custom.js", import.meta.url), "utf8");
const css = readFileSync(new URL("../styles.css", import.meta.url), "utf8");

const home = main.slice(main.indexOf("function homeViewB()"), main.indexOf("function homeView()"));
const hero = home.slice(home.indexOf('<section class="hm-hero">'), home.indexOf("</section>"));

test("«اطلب أي حاجة» is the hero's primary button", () => {
  assert.match(hero, /<h1 class="hm-title">اطلب أي حاجة في شبين<\/h1>/);
  assert.match(hero, /class="hm-cta hm-cta-primary" data-action="open-custom-request">اطلب أي حاجة</);
  // «شوف الخدمات» stays, one step down: the sections are still there.
  assert.match(hero, /class="hm-cta hm-cta-secondary" data-action="home-sectors"/);
  assert.ok(hero.indexOf("hm-cta-primary") < hero.indexOf("hm-cta-secondary"), "the ask is drawn before the quieter doors");
});

test("the ask leads the page: above the ticker, every shelf and the sectors", () => {
  const ask = home.indexOf('data-action="open-custom-request"');
  assert.ok(ask > -1, "the home page carries the ask");
  const after = ["${offerTicker()}", "${pickedForYou()}", '${homeTopShelf("best")}', '${homeTopShelf("most")}', 'id="sectors"', "${homeLastOrder()}"];
  for (const block of after) {
    const at = home.indexOf(block);
    assert.ok(at > ask, block + " comes after the ask");
  }
  // the search field still belongs to the hero, under the buttons
  assert.ok(hero.indexOf('data-form="home-search"') > hero.indexOf("hm-cta-primary"));
});

test("the page says it once: the card that repeated the ask is gone", () => {
  assert.equal((home.match(/data-action="open-custom-request"/g) || []).length, 1, "one ask button on the home page");
  assert.doesNotMatch(home, /customRequestCard/);
  assert.doesNotMatch(custom, /export function customRequestCard/);
  assert.doesNotMatch(main, /import \{[^}]*customRequestCard/);
});

test("the ask keeps the guest promise and the modal still opens for anyone", () => {
  // the explanation the card carried now sits in the hero, unchanged in meaning
  assert.match(hero, /حتى من محل مش على وصلة/);
  assert.match(main, /else if \(action === "open-custom-request"\) \{\s*state\.modal = "custom-request";/);
  // a visitor with no account is asked to sign in at send time only
  assert.match(custom, /هنسألك تسجل دخول لحظة الإرسال بس/);
});

test("the primary button gets its own row and the hero keeps a label above the title", () => {
  assert.match(css, /\.hm-eyebrow \{[^}]*font-weight: 800/);
  assert.match(css, /\.hm-ctas-ask \{ grid-template-columns: 1fr 1fr; \}/);
  assert.match(css, /\.hm-ctas-ask \.hm-cta-primary \{ grid-column: 1 \/ -1; min-height: 56px; font-size: 20px; \}/);
  assert.match(css, /\.hm-ctas-ask\.is-single \{ grid-template-columns: 1fr; \}/);
});
