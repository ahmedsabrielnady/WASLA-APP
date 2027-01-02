import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const main = readFileSync(new URL("../src/main.js", import.meta.url), "utf8");
const css = readFileSync(new URL("../styles.css", import.meta.url), "utf8");
const terms = readFileSync(new URL("../terms.html", import.meta.url), "utf8");
const cancellation = readFileSync(new URL("../cancellation.html", import.meta.url), "utf8");

test("a sector page carries exactly one h1", () => {
  // The visible hero heading is the page heading; the screen-reader heading only stands in when the hero is absent.
  // The hero heading names the group you are standing in («سوبر ماركت › فاكهة»), so it is built from heroTitle.
  assert.match(main, /<h1>\$\{escapeHTML\(heroTitle\)\}<\/h1>/);
  assert.match(main, /const heroTitle = activeGroup \? `\$\{sector\.title\} › \$\{activeGroup\.label\}` : sector\.title;/);
  assert.match(main, /\$\{hero \? "" : `<h1 class="sr-only">\$\{escapeHTML\(sector\.title\)\}<\/h1>`\}/);
  assert.doesNotMatch(main, /<button class="back-link" data-action="home">› كل الأقسام<\/button>\s*<h1 class="sr-only">/);
});

test("only the store link makes the merchant name a page heading", () => {
  const head = main.slice(main.indexOf("function storeHeadCard("), main.indexOf("function storeHeadCard(") + 700);
  // The same card sits on the سوبر ماركت shelf, where the sector hero owns the h1.
  assert.match(head, /const name = heading \? `<h1>\$\{escapeHTML\(title\)\}<\/h1>` : `<strong>\$\{escapeHTML\(title\)\}<\/strong>`;/);
  assert.match(main, /\$\{storeHeadCard\(m\.display_name, true\)\}/);
  assert.match(main, /\$\{category === "market" \? storeHeadCard\(def\?\.title \|\| "سوبر ماركت"\) : ""\}/);
  assert.match(css, /\.store-head-body h1,/);
});

test("the cart bar states the delivery fee truthfully", () => {
  const bar = main.slice(main.indexOf("function cartBar("), main.indexOf("function cartBar(") + 1200);
  // The number on the bar is the database's quote now, never a fee the browser guessed from a lookup
  // that could fail silently: what the customer sees is what the order charges.
  assert.match(bar, /const quote = cartQuoteFor\(category\);/);
  assert.doesNotMatch(bar, /merchantFee\(/);
  assert.match(bar, /const total = quote\.status === "ready" \? formatEGP\(quote\.data\.grand_total\) : "—";/);
  assert.match(bar, /"بنجهّز الإجمالي…"/);
  assert.doesNotMatch(bar, /شامل التوصيل النقدي/);
});

test("checkout stays closed until the database prices the cart", () => {
  const panel = main.slice(main.indexOf("function cartPanel("), main.indexOf("function storeHero("));
  assert.match(panel, /const quoteReady = quote\.status === "ready";/);
  assert.match(panel, /const disabled = state\.busy \|\| CONFIG\.isPublicPreview \|\| !quoteReady \? "disabled" : "";/);
  assert.match(panel, /quote\.status === "error" \? `<p class="form-error" role="alert">/);
  const at = main.indexOf('if (form.dataset.form === "cart-checkout")');
  const submit = main.slice(at, at + 2400);
  assert.match(submit, /const quoteNow = cartQuoteFor\(category\);/);
  assert.match(submit, /if \(quoteNow\.status !== "ready"\) throw new Error/);
});

test("a grocery word is not thrown onto an empty تسوق shelf", () => {
  const at = main.indexOf('if (form.dataset.form === "home-search")');
  const handler = main.slice(at, at + 1800);
  assert.match(handler, /const marketIds = \(state\.storeSearch\.market && state\.storeSearch\.market\.ids\) \|\| \[\];/);
  assert.match(handler, /const shopRows = await dataApi\.searchProductsRanked\(\{ category: "shop", q: term, limit: 24 \}\)/);
  assert.match(handler, /if \(shopRows\.length\) \{/);
});

test("the bottom tab bar is a full-width bar on a wide screen, not a floating pill", () => {
  assert.match(css, /@media \(min-width: 900px\) \{\s*\.bnav \{ max-width: none;/);
  assert.match(css, /body\.has-bnav \.site-footer \{ padding-bottom: calc\(96px \+ env\(safe-area-inset-bottom\)\); \}/);
});

test("the policy pages say cash on delivery and cover store orders", () => {
  assert.match(terms, /الدفع كاش عند الاستلام/);
  assert.match(terms, /مندوب التوصيل/);
  assert.match(cancellation, /الدفع كاش عند الاستلام/);
  assert.match(cancellation, /طلب المتجر \(منتجات أو توصيل\)/);
  assert.match(cancellation, /خروجه للتوصيل/);
});

test("the cart bar does not stack body padding on top of the footer's own reserve", () => {
  assert.match(css, /body\.has-bnav:has\(\.cart-bar\) \{ padding-bottom: 0; \}/);
  assert.match(css, /\.site-footer \{ padding-bottom: calc\(168px \+ env\(safe-area-inset-bottom, 0px\)\); \}/);
});

test("a new deploy reaches a page that is already open without reloading it", () => {
  // A deploy used to reload the page under whoever was using it. It now waits and offers one line.
  assert.doesNotMatch(main, /controllerchange", reloadIfIdle/);
  assert.match(main, /registration\.waiting && navigator\.serviceWorker\.controller/);
  assert.match(main, /waiting\.postMessage\(\{ type: "SKIP_WAITING" \}\)/);
  assert.match(main, /registration\.update\(\)/);
});

test("the build tag in the footer matches the service worker version and the progress plan is off", async () => {
  const sw = (await import("node:fs")).readFileSync(new URL("../sw.js", import.meta.url), "utf8");
  const v = (sw.match(/wasla-shell-v(\d+)/) || [])[1];
  assert.match(main, new RegExp("const BUILD_ID = " + v + ";"));
  assert.match(main, /function canSeeRoadmap\(\) \{\s*return false;/);
  assert.doesNotMatch(main, /^\s*loadRoadmap\(\)$/m);
});

test("admin passes the customer gates and has a reversible preview-as-customer mode", async () => {
  assert.match(main, /function isCustomerLike\(\) \{ return \["customer", "admin"\]\.includes\(state\.profile\?\.role\); \}/);
  assert.match(main, /const canSeeOrders = seesCustomerUi\(\);/);
  assert.match(main, /items\.push\(\['orders', "سلتي وطلباتي"\], \['preview-guest', "معاينة كعميل"\]\)/);
  // entry keeps the real session and visitor cart keys; exit puts them back; requests go out as a visitor while on
  assert.match(main, /setAnonymousView\(true\)/);
  assert.match(main, /setAnonymousView\(false\)/);
  assert.match(main, /savedGuest/);
  assert.match(main, /data-action="exit-preview">رجوع لحسابي/);
  assert.match(main, /if \(state\.previewGuest\) \{ showToast\("ده وضع معاينة العميل/);
  const supa = (await import("node:fs")).readFileSync(new URL("../src/supabase.js", import.meta.url), "utf8");
  assert.match(supa, /if \(anonymousView\) return null;/);
  // other roles are unchanged
  assert.doesNotMatch(main, /\["customer", "admin", "staff"/);
});

test("the account chip shows the first name for every role", () => {
  const src = main.slice(main.indexOf("function firstNameOf"), main.indexOf("\n}\n", main.indexOf("function firstNameOf")) + 3);
  const firstNameOf = new Function(src + "; return firstNameOf;")();
  assert.equal(firstNameOf("أحمد صبري"), "أحمد");
  assert.equal(firstNameOf("  Sara  Ali "), "Sara");
  assert.equal(firstNameOf("ismail.hassan92@mail.com"), "ismail");
  assert.equal(firstNameOf("عبدالرحمنمحمدالسيد"), "عبدالرحم…");
  assert.equal(firstNameOf(""), "حسابي");
  assert.equal(firstNameOf("@x"), "حسابي");
  assert.match(main, /const initial = escapeHTML\(firstNameOf\(displayName\)\)/);
});
