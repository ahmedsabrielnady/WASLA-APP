import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";

// Ahmed, 27 Dec (Telegram 268939426, «شيلة»): the launch offer comes off the site completely.
const BANNED = /أول ١٠ حرفيين|٣ شهور مجاناً|عرض الإطلاق|PROVIDER_LAUNCH_OFFER|launchOfferBanner/;

test("the launch offer is gone from the provider code and both join modals", () => {
  for (const file of ["main.js", "provider.js"]) {
    const text = readFileSync(new URL(`../src/${file}`, import.meta.url), "utf8");
    assert.doesNotMatch(text, BANNED, file);
  }
});

test("no page or document still prints the offer to a visitor", () => {
  const root = new URL("../", import.meta.url);
  const pages = readdirSync(root).filter((f) => f.endsWith(".html"));
  for (const page of pages) {
    assert.doesNotMatch(readFileSync(new URL(page, root), "utf8"), BANNED, page);
  }
});
