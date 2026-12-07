import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { PROVIDER_LAUNCH_OFFER, launchOfferBanner } from "../src/provider.js";

const EXACT = "أول ١٠ حرفيين يسجلوا في وصلة: ٣ شهور مجاناً بالكامل، من غير عمولة ولا اشتراك.";

test("the offer is the founder's exact sentence", () => {
  assert.equal(PROVIDER_LAUNCH_OFFER, EXACT);
  assert.match(launchOfferBanner(), new RegExp(EXACT.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")));
});

test("it says nothing about what happens after the three months", () => {
  assert.doesNotMatch(PROVIDER_LAUNCH_OFFER, /%|٪|نسبة|بعدها|بعد كده/);
});

test("both join forms show it above the fields", () => {
  const main = readFileSync(new URL("../src/main.js", import.meta.url), "utf8");
  const apply = main.slice(main.indexOf("function providerApplyModal()"), main.indexOf("function locationFields("));
  assert.match(apply, /\$\{launchOfferBanner\(\)\}/);
  assert.ok(apply.indexOf("launchOfferBanner()") < apply.indexOf('<form data-form="provider-apply"'));

  const invite = main.slice(main.indexOf("function providerInviteModal()"), main.indexOf("function providerApplyModal()"));
  assert.match(invite, /\$\{launchOfferBanner\(\)\}/);
  assert.ok(invite.indexOf("launchOfferBanner()") < invite.indexOf('<form data-form="provider-invite"'));
});

test("the provider-facing pitch carries the same sentence", () => {
  const main = readFileSync(new URL("../src/main.js", import.meta.url), "utf8");
  const pitch = main.slice(main.indexOf("عندك سباكة أو كهرباء أو نجارة؟") - 400, main.indexOf("عندك سباكة أو كهرباء أو نجارة؟") + 900);
  assert.match(pitch, /PROVIDER_LAUNCH_OFFER/);
});
