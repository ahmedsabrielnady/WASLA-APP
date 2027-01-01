import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// Ahmed's roadmap after the open application shipped: a new service order goes to the next approved
// technician on rotation, reaches him on Telegram, and moves on after five minutes if he does not answer.

const main = readFileSync(new URL("../src/main.js", import.meta.url), "utf8");
const provider = readFileSync(new URL("../src/provider.js", import.meta.url), "utf8");
const api = readFileSync(new URL("../src/supabase.js", import.meta.url), "utf8");
const sql = readFileSync(
  new URL("../supabase/migrations/20261207110000_service_order_round_robin.sql", import.meta.url),
  "utf8"
);
const sqlQuiet = readFileSync(
  new URL("../supabase/migrations/20261207120000_service_order_unassigned_alert.sql", import.meta.url),
  "utf8"
);

test("a service order with no provider is assigned at insert time, and only for home service", () => {
  assert.match(sql, /create trigger orders_auto_assign_service/);
  assert.match(sql, /when \(new\.provider_id is null and new\.item_id is not null and new\.sector in \('maintenance','car'\)\)/);
  assert.match(sql, /perform public\.assign_service_order\(new\.id, 'auto'\)/);
  assert.match(sql, /exception when others then\s+return new;/, "a failed assignment never blocks the customer's order");
});

test("the rotation skips whoever was already tried and picks the longest-idle technician", () => {
  assert.match(sql, /not \(p\.id = any\(coalesce\(p_exclude, '\{\}'::uuid\[\]\)\)\)/);
  assert.match(sql, /order by p\.last_order_assigned_at nulls first, p\.id/);
  assert.match(sql, /from public\.order_assignments a where a\.order_id = p_order/);
  assert.match(sql, /where p\.approved and p\.active and not p\.is_test/);
  assert.match(sql, /c\.service_item_id = v_item and c\.active/, "the technician must cover the exact service item");
});

test("five minutes without an answer moves the order to the next technician", () => {
  assert.match(sql, /a\.assigned_at < pg_catalog\.now\(\) - interval '5 minutes'/);
  assert.match(sql, /outcome = 'timeout'/);
  assert.match(sql, /set provider_id = null/);
  assert.match(sql, /select cron\.schedule\('service-order-reassign', '\* \* \* \* \*'/);
});

test("when nobody is left the owner hears about it instead of the order going quiet", () => {
  assert.match(sql, /if v_next is null then/);
  assert.match(sql, /طلب خدمة محتاج إسناد يدوي/);
  assert.match(sql, /exception when others then\s+null;/, "a failed alert never breaks the reassignment pass");
});

test("the technician accepts or apologises from his own page, and the order moves on immediately", () => {
  assert.match(provider, /data-action="provider-accept-service"/);
  assert.match(provider, /data-action="provider-release-service"/);
  assert.match(provider, /عندك ٥ دقايق تقبل الطلب، وبعدها بيتحول لفني تاني\./);
  assert.match(main, /action === "provider-accept-service" \|\| action === "provider-release-service"/);
  assert.match(api, /rpc\/provider_accept_service_order/);
  assert.match(api, /rpc\/provider_release_service_order/);
  assert.match(sql, /create or replace function public\.provider_accept_service_order/);
  assert.match(sql, /create or replace function public\.provider_release_service_order/);
  assert.match(sql, /if v_o\.provider_id is distinct from v_pid then raise exception/, "only the assigned technician can answer");
  assert.match(sql, /perform public\.assign_service_order\(p_order, 'declined'\)/, "an apology reassigns at once");
});

test("the technician sees the Telegram link bar, so the order alert has somewhere to land", () => {
  assert.match(main, /\["merchant", "technician"\]\.includes\(state\.profile\?\.role\) \? prov\.mod\.telegramBanner/);
});

test("one order raises one alert: the generic unassigned line steps aside for the round-robin", () => {
  assert.match(sqlQuiet, /if new\.sector in \('maintenance','car'\) and new\.item_id is not null then return null; end if;/);
  assert.match(sqlQuiet, /if v_pid is null then/, "the round-robin speaks up when nobody covers the item");
  assert.match(sqlQuiet, /مفيش فني معتمد متاح للخدمة دي دلوقتي/);
});

test("the alert speaks about a service, the address and the five minutes", () => {
  assert.match(sql, /طلب خدمة جديد محتاج تأكيد/);
  assert.match(sql, /الخدمة: /);
  assert.match(sql, /العنوان: /);
  assert.match(sql, /عندك ٥ دقايق تقبل الطلب، وبعدها بيتحول لفني تاني\./);
  assert.match(sql, /select name into v_name from public\.service_items where id = new\.item_id/,
    "the bell line reads the service item, not a missing product");
});
