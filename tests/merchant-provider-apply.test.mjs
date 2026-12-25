import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// Ahmed (25 Dec, Telegram 252742499): «ضيف نوع تاجر» — a shop can sign up from /join like a clinic, a
// teacher and a technician. His rule from day one holds: nobody appears on the platform before he approves.

const main = readFileSync(new URL("../src/main.js", import.meta.url), "utf8");
const api = readFileSync(new URL("../src/supabase.js", import.meta.url), "utf8");
const sql = readFileSync(new URL("../supabase/migrations/20261225190000_merchant_apply.sql", import.meta.url), "utf8");

test("the shared application form offers a shop, with the two categories the site already has", () => {
  const start = main.indexOf("function providerApplyFields()");
  assert.ok(start > -1);
  const block = main.slice(start, start + 4200);
  assert.match(block, /<option value="merchant">تاجر \(محل\)<\/option>/);
  assert.match(block, /data-apply-group="merchant"/);
  assert.match(block, /name="merchant_category"/);
  assert.match(block, /name="merchant_area"/);
  assert.match(main, /APPLY_MERCHANT_CATEGORIES = Object\.freeze\(\[\s*\["سوبر ماركت"/);
  assert.match(main, /\["تسوق"/);
});

test("the shop path swaps the fields like the other kinds and sends its own call", () => {
  assert.match(main, /event\.target\.value === "merchant" \? "merchant"/);
  assert.match(main, /const isMerchant = trade === "merchant";/);
  assert.match(main, /dataApi\.applyProviderMerchant\(\{ display_name: displayName, specialty, area \}\)/);
  assert.match(api, /rpc\/apply_provider_merchant/);
  assert.match(api, /p_specialty/);
});

test("the database keeps an application unapproved, so a shop never appears before the founder approves it", () => {
  assert.match(sql, /create or replace function public\.apply_provider_merchant/);
  assert.match(sql, /security definer/);
  assert.match(sql, /values \(v_uid, 'merchant', v_name, v_specialty, v_area, false, true, false\)/);
  assert.match(sql, /revoke all on function public\.apply_provider_merchant\(text, text, text\) from public;/);
  assert.match(sql, /grant execute on function public\.apply_provider_merchant\(text, text, text\) to authenticated;/);
  assert.match(sql, /v_specialty not in \('سوبر ماركت', 'تسوق'\)/);
});
