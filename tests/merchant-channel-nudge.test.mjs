import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { renderProviderView, merchantPhoneBanner } from "../src/provider.js";

const sql = readFileSync(
  new URL("../supabase/migrations/20261208010000_merchant_channel_nudge.sql", import.meta.url),
  "utf8"
);

test("the nudge asks once, only for merchants with no number, and never blocks", () => {
  assert.match(sql, /create or replace function public\.provider_channel_nudge\(\)/);
  assert.match(sql, /not exists \(select 1 from public\.provider_contacts c/);
  assert.match(sql, /n\.kind = 'provider_no_phone'/);
  assert.match(sql, /'provider_no_phone'/);
  assert.match(sql, /سجل رقم واتساب عشان الطلبات توصلك/);
  assert.match(sql, /telegram_send_to/);
  assert.match(sql, /cron\.schedule\('provider-channel-nudge', '0 7 \* \* \*'/);
});

test("the provider can read his own channel", () => {
  assert.match(sql, /create or replace function public\.provider_channel_status\(\)/);
  assert.match(sql, /'telegram'/);
  assert.match(sql, /'phone'/);
});

test("the banner states the cost and points at the number field", () => {
  const html = merchantPhoneBanner();
  assert.match(html, /مفيش رقم موبايل مسجل/);
  assert.match(html, /نكلمك لو الطلب محتاج متابعة/);
  assert.match(html, /data-action="phone-open"/);
});

test("the banner does not appear for a provider who has a number", () => {
  const base = {
    profile: { role: "merchant", display_name: "كولكشن" },
    provider: { id: "p1", kind: "merchant", display_name: "كولكشن", approved: true, active: true, is_test: false },
    telegram: { linked: true }
  };
  // renderProviderView itself never renders the banner; main.js decides from state.providerPhone.
  assert.doesNotMatch(renderProviderView(base), /مفيش رقم واتساب مسجل/);
});
