import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const main = readFileSync(new URL("../src/main.js", import.meta.url), "utf8");

// The clinic action handlers moved to their own module; the wiring still has to exist somewhere.
const clinicActions = readFileSync(new URL("../src/views/clinic-actions.js", import.meta.url), "utf8");
const app = main + clinicActions;
const css = readFileSync(new URL("../styles.css", import.meta.url), "utf8");

test("the home page shows the picked-for-you row above the sectors", () => {
  const home = main.slice(main.indexOf("function homeViewB()"), main.indexOf("function homeView()"));
  assert.match(home, /\$\{pickedForYou\(\)\}/);
  assert.ok(home.indexOf("${pickedForYou()}") < home.indexOf('id="sectors"'));
  assert.match(main, /<h2 class="hm-h">اخترنا لك<\/h2>/);
});

test("a guest's views stay on the device and never reach the server", () => {
  // Local history is written for everyone; the server call is signed-in only.
  assert.match(app, /recordProductView\(product\.id\);\n\s*if \(state\.user\?\.id\) \{ try \{ dataApi\.recordView\("product"/);
  assert.match(app, /if \(pid\) \{ recordProductView\(pid\); if \(state\.user\?\.id\) dataApi\.recordView\("product"/);
  assert.match(main, /if \(button\.dataset\.sellerId && state\.user\?\.id\) dataApi\.recordView\("seller"/);
  assert.match(main, /const VIEW_STORAGE_PREFIX = "wasla\.views\.v1:"/);
});

test("history carries into the account on sign-in and the row hides when it has nothing", () => {
  assert.match(main, /adoptGuestViews\(\);/);
  assert.match(main, /localStorage\.removeItem\(viewHistoryKey\(null\)\)/);
  assert.match(main, /if \(!items\.length\) return "";/);
  assert.match(main, /\.filter\(\(p\) => p && Number\(p\.stock\) > 0\)/);
});

test("the row scrolls sideways without widening the page", () => {
  assert.match(css, /\.hm-picked \.picked-strip \{[^}]*overflow-x: auto/);
  // Two whole cards at 390, so the next card is never sliced through its name or price.
  assert.match(css, /\.hm-picked \.picked-strip > \.product-card \{[^}]*flex: 0 0 calc\(50% - 5px\)/);
  assert.match(css, /@media \(min-width: 900px\) \{ \.hm-picked \.picked-strip > \.product-card \{ flex: 0 0 180px/);
});

test("the home page loads the catalogue itself instead of waiting for a store visit", () => {
  assert.match(main, /state\.view === "home" && !Array\.isArray\(state\.products\) && !state\.productsBoot/);
  assert.match(main, /ensureProducts\(\)\.then\(\(\) => \{ if \(state\.view === "home"\) render\(\); \}\)/);
});

test("notifications open their item and admins see no dead add controls", () => {
  assert.match(main, /data-action="notif-open"/);
  assert.match(main, /action === "notif-open"/);
  assert.match(main, /const cantBuy = Boolean\(state\.user\?\.id\) && !isCustomerLike\(\)/);
  assert.match(css, /\.hm-picked \.picked-strip \.pc-ctl \{ position: static/);
});
