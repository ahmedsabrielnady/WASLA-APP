import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { parseRoute, routeForState } from "../src/router.js";

const main = readFileSync(new URL("../src/main.js", import.meta.url), "utf8");
const redirects = readFileSync(new URL("../_redirects", import.meta.url), "utf8");

test("/join is a real address both ways", () => {
  assert.deepEqual(parseRoute("/join", ""), { view: "join" });
  assert.deepEqual(parseRoute("/join/", ""), { view: "join" });
  assert.equal(routeForState({ view: "join" }), "/join");
});

test("Cloudflare serves the app at /join instead of a 404", () => {
  assert.match(redirects, /^\/join\s+\/index\.html\s+200$/m);
  assert.match(redirects, /^\/join\/\*\s+\/index\.html\s+200$/m);
});

test("the page renders the form and the founder's offer for a stranger", () => {
  const join = main.slice(main.indexOf("function providerApplyFields()"), main.indexOf("function providerApplyModal()"));
  assert.match(join, /launchOfferBanner\(\)/);
  assert.match(join, /data-action="join-auth"/);
  assert.match(join, /name="display_name"/);
  assert.match(join, /name="specialty"/);
  assert.match(join, /name="area"/);
  // A stranger is told what happens next rather than hitting a wall.
  assert.match(join, /محتاجين حساب عشان نبعتلك حالة الطلب/);
  assert.match(join, /نرجعك لنفس الصفحة/);
});

test("a signed-in customer submits the same application from /join", () => {
  const join = main.slice(main.indexOf("function providerApplyFields()"), main.indexOf("function providerApplyModal()"));
  assert.match(join, /data-form="provider-apply"/);
  assert.match(join, /إرسال طلب الانضمام/);
});

test("signing in from /join comes back to /join", () => {
  assert.match(main, /state\.returnTo === "join" && state\.profile\?\.role === "customer"/);
  assert.match(main, /state\.returnTo = "join";/);
});

test("the edge worker lets /join through to the app shell", () => {
  const middleware = readFileSync(new URL("../functions/_middleware.js", import.meta.url), "utf8");
  const plain = middleware.match(/const PLAIN_PAGES = new Set\(\[([^\]]*)\]\)/);
  assert.ok(plain, "PLAIN_PAGES is declared");
  assert.match(plain[1], /"\/join"/, "/join must be an allowed plain page, otherwise the worker 404s it before the app sees it");
});
