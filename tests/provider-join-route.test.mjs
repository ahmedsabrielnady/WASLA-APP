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

test("/join is a real file, not a rewrite that the edge can drop", () => {
  // The 200-rewrite rules answered /orders and /support but never /join on PROD: the edge
  // normalised the clean path away and the app was unreachable at the address we hand out.
  // A real join.html is served the same way /terms is.
  const page = readFileSync(new URL("../join.html", import.meta.url), "utf8");
  assert.match(page, /<!doctype html>/i);
  assert.doesNotMatch(redirects, /^\/join\s/m);
});

test("the page renders the form and no launch offer for a stranger", () => {
  // The founder asked for the launch offer to come off /join on 26 Dec 2026 (it is still on the
  // provider-facing pitch and the invite modal; those are not this page). The page must carry the
  // form and the next steps, and no offer block at all — not an empty one either.
  const join = main.slice(main.indexOf("function providerApplyFields()"), main.indexOf("function providerApplyModal()"));
  assert.doesNotMatch(join, /launchOfferBanner\(\)/);
  assert.doesNotMatch(join, /PROVIDER_LAUNCH_OFFER/);
  assert.doesNotMatch(join, /عرض الإطلاق/);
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

test("the edge worker serves /join from its own real page", () => {
  const middleware = readFileSync(new URL("../functions/_middleware.js", import.meta.url), "utf8");
  const clean = middleware.match(/const CLEAN_PAGES = new Set\(\[([^\]]*)\]\)/);
  assert.ok(clean, "CLEAN_PAGES is declared");
  assert.match(clean[1], /"\/join"/, "/join must be a clean page, otherwise the worker never serves it");
  const page = readFileSync(new URL("../join.html", import.meta.url), "utf8");
  assert.match(page, /src="\/src\/main\.js"/, "join.html must boot the same app as index.html");
  assert.match(page, /سجل شغلك في وصلة/, "join.html carries the provider title");
});

test("no phone-support number is offered on the account sheet", () => {
  // The number in the sheet came from the platform setting, was never verified as a monitored line,
  // and a Facebook post was about to send tradespeople straight into it.
  assert.doesNotMatch(main, /support-recover/);
  assert.doesNotMatch(main, /كلّم الدعم على/);
  assert.doesNotMatch(main, /كلّم الدعم وهو بيرجّعلك/);
});

test("the support line prints only once the owner has confirmed it, and never as a literal in the code", () => {
  assert.match(main, /const SUPPORT_PHONE_CONFIRMED = true;/);
  assert.match(main, /SUPPORT_PHONE_CONFIRMED \? supportDial\(state\.supportPhone\) : null/);
  // The number stays in the platform settings: no phone number is written into the app code.
  assert.doesNotMatch(main, /01555196375|201555196375/);
  assert.match(main, /href="tel:\$\{dial\.tel\}">اتصل</);
  assert.match(main, /href="https:\/\/wa\.me\/\$\{dial\.wa\}"/);
});
