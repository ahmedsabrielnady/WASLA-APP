import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const css = readFileSync(new URL("../styles.css", import.meta.url), "utf8");

test("the stylesheet starts with a real @import so the webfont still loads", () => {
  assert.ok(css.startsWith("@import url("), "styles.css must begin with @import url(...)");
  assert.doesNotMatch(css.slice(0, 20), /^ximport/);
});

test("green stays the primary colour and the fire accent is declared for offers", () => {
  assert.match(css, /--green:\s*#00a878/i);
  assert.match(css, /--fire:\s*#ff5a1f/i);
  assert.match(css, /Fire accent — offers and ads only/);
});

test("offer surfaces use the fire accent", () => {
  const adTag = css.match(/\.ad-tag \{[^}]*\}/)[0];
  assert.match(adTag, /var\(--fire-ink\)/);
  assert.match(adTag, /var\(--fire-soft\)/);
  const sectorOffer = css.match(/\.sector-offer \{[^}]*\}/)[0];
  assert.match(sectorOffer, /var\(--fire-line\)/);
});

test("status, notices and alerts no longer borrow the offer colour", () => {
  const stNew = css.match(/\.status-pill\.st-new \{[^}]*\}/)[0];
  assert.doesNotMatch(stNew, /#fff4d6|#8a5a00/);
  assert.match(stNew, /var\(--neutral-soft\)/);
  const notice = css.match(/\n\.notice \{[^}]*\}/)[0];
  assert.doesNotMatch(notice, /#fff8e6|#7b642a/);
  const lowStockRules = [...css.matchAll(/\.low-stock \{[^}]*\}/g)].map((m) => m[0]);
  assert.ok(lowStockRules.length >= 2);
  for (const rule of lowStockRules) {
    assert.doesNotMatch(rule, /--ds-amber|#b45309/);
    assert.match(rule, /var\(--alert-(ink|soft)\)/);
  }
  const pcv2 = css.match(/\.pcv2 \.low-stock \{[^}]*\}/)[0];
  assert.doesNotMatch(pcv2, /#b45309/);
});
