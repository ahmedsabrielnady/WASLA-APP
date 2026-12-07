import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// The bell said «حالة طلبك اتغيرت: ... confirmed» because notifications.info stores a short status code
// and the page printed it raw whenever the order itself was not loaded. The code is now said in Arabic.

const main = readFileSync(new URL("../src/main.js", import.meta.url), "utf8");
const custom = readFileSync(new URL("../src/custom.js", import.meta.url), "utf8");
const domain = readFileSync(new URL("../src/domain.js", import.meta.url), "utf8");

test("a status notification is said in Arabic, not with the raw database code", () => {
  const start = main.indexOf("const NOTIFICATION_STATUS_TEXT");
  assert.ok(start > -1, "the status wording is a named map");
  const block = main.slice(start, start + 900);
  for (const code of ["confirmed", "in_progress", "done", "cancelled", "out_for_delivery"]) {
    assert.match(block, new RegExp(`${code}: "`), `the map covers ${code}`);
  }
  assert.match(main, /function notificationInfoLine\(notification\)/);
  assert.match(main, /if \(NOTIFICATION_CODE_KINDS\.has\(notification\.kind\)\) return NOTIFICATION_STATUS_TEXT\[code\] \|\| "";/);
});

test("neither the bell nor the toast prints notifications.info raw any more", () => {
  assert.doesNotMatch(main, /`\$\{NOTIFICATION_TEXT\[n\.kind\] \|\| ""\} \$\{n\.info\}`/, "the bell no longer glues the raw info on");
  assert.doesNotMatch(main, /const info = String\(top\.info \|\| ""\)\.trim\(\);/, "the toast no longer reads the raw info");
  assert.match(main, /const info = notificationInfoLine\(top\);/);
  assert.match(main, /const infoLine = notificationInfoLine\(n\);/);
});

test("a uuid fragment is never shown in place of a reference", () => {
  assert.doesNotMatch(main, /const opaque = n\.ref_id/, "no four-character uuid fragment on the card");
  assert.doesNotMatch(main, /targetLabel \|\| \(targetType \? opaque : ""\)/);
});

test("every status shown to a customer or a provider has an Arabic fallback", () => {
  assert.doesNotMatch(main, /CHANGE_STATUS_LABEL\[r\.status\] \|\| r\.status/, "change requests fall back to the Arabic label");
  assert.doesNotMatch(main, /labels\[p\.status\] \|\| p\.status/, "procedure rows fall back to the Arabic label");
  assert.doesNotMatch(custom, /CUSTOM_STATUS_LABEL\[r\.status\] \|\| r\.status/, "a custom request never shows its raw status");
  assert.match(domain, /export function statusLabel\(value\) \{\s+return STATUS_LABELS\[value\] \?\? "حالة غير معروفة";/);
});
