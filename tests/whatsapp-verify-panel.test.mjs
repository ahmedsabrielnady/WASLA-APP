import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const main = readFileSync("src/main.js", "utf8");
const config = readFileSync("src/config.js", "utf8");
const api = readFileSync("src/supabase.js", "utf8");

test("the verify panel is hidden until a business number exists", () => {
  assert.match(config, /whatsappNumber: ""/);
  assert.match(config, /whatsappVerifyEnabled: ON_TEST_ALIAS/);
  assert.match(main, /CONFIG\.whatsappVerifyEnabled && CONFIG\.whatsappNumber\) items\.push\(\['verify-phone'/);
});

test("the panel builds a customer-initiated wa.me link with the code prefilled", () => {
  assert.match(main, /https:\/\/wa\.me\/\$\{CONFIG\.whatsappNumber\}\?text=\$\{text\}/);
  assert.match(main, /encodeURIComponent\("وصلة " \+ code\)/);
  assert.doesNotMatch(main, /wa\.me\/\d/);
});

test("the panel talks to the verification RPCs and nothing else", () => {
  assert.match(api, /whatsappIssueCode\(phone\)/);
  assert.match(api, /whatsappIsVerified\(phone\)/);
  assert.match(api, /\/rest\/v1\/rpc\/whatsapp_issue_code/);
  assert.match(api, /\/rest\/v1\/rpc\/whatsapp_is_verified/);
});

test("a local number is converted to international form before it is sent", () => {
  assert.match(main, /function toWaPhone\(value\)/);
  assert.match(main, /if \(\/\^01\\d\{9\}\$\/\.test\(d\)\) return "20" \+ d\.slice\(1\)/);
  assert.match(main, /اكتب رقم موبايل مصري صحيح يبدأ بـ 01/);
});
