import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// Owner decision, 7 Dec: «أنا هبقى اتفق معاهم» — the commission is not one rate. Every merchant
// and every service provider has his own rate, agreed with the founder, and no rate moves by
// itself. Before this migration the ledger only booked sector='store' at one platform rate, so
// service orders (maintenance, nursing, education, car, delivery) were never charged anything.

const sql = readFileSync(new URL("../supabase/migrations/20261207210000_per_provider_commission.sql", import.meta.url), "utf8");
const operations = readFileSync(new URL("../src/operations.js", import.meta.url), "utf8");
const main = readFileSync(new URL("../src/main.js", import.meta.url), "utf8");
const api = readFileSync(new URL("../src/supabase.js", import.meta.url), "utf8");
const provider = readFileSync(new URL("../src/provider.js", import.meta.url), "utf8");

test("each provider carries his own rate, defaulting to zero", () => {
  assert.match(sql, /add column commission_bp integer not null default 0/);
  assert.match(sql, /check \(commission_bp >= 0 and commission_bp <= 10000\)/);
});

test("the migration never changes a rate that already exists", () => {
  // The seed only runs while the column is still missing, so re-running the file cannot
  // overwrite a rate the founder typed later.
  assert.match(sql, /if exists \(select 1\s+from information_schema\.columns[\s\S]{0,200}column_name = 'commission_bp'\) then\s+return;/);
  const seed = sql.slice(sql.indexOf("update public.providers set commission_bp"));
  assert.match(seed, /where kind = 'merchant'/, "only merchants are seeded, with the rate they are charged today");
});

test("the ledger books the provider's own rate on every sector", () => {
  const body = sql.slice(sql.indexOf("create or replace function public.commission_book_order"), sql.indexOf("create or replace function public.commission_sync_on_order"));
  assert.match(body, /v_rate := public\.provider_commission_bp\(o\.provider_id\)/);
  assert.doesNotMatch(body, /sector is distinct from 'store'/, "service orders are charged too");
  assert.match(body, /if v_rate <= 0 then return; end if;/, "a zero rate books nothing");
  assert.match(body, /if o\.provider_id is null or o\.status = 'cancelled' then return; end if;/);
});

test("a service order is re-booked when it gets priced or assigned", () => {
  assert.match(sql, /after insert or update of status, price_egp, provider_id on public\.orders/);
  assert.match(sql, /new\.provider_id is distinct from old\.provider_id/);
});

test("there is one writer: the old delivery-time accrual delegates to the ledger", () => {
  const core = sql.slice(sql.indexOf("create or replace function public.accrue_platform_commission_core"));
  assert.match(core, /perform public\.commission_book_order\(p_order_id\)/);
  assert.doesNotMatch(core, /store_rate_bp/, "the old per-category rate is gone");
});

test("only the founder sets a rate, one provider at a time", () => {
  const fn = sql.slice(sql.indexOf("create or replace function public.admin_set_provider_commission"));
  assert.match(fn, /if v_role is distinct from 'admin' then/);
  assert.match(fn, /update public\.providers set commission_bp = p_bp where id = p_provider/);
  assert.doesNotMatch(fn, /store_rate_bp|grocery_rate_bp|food_rate_bp/, "no category rate is read");
});

test("the statement works for every provider kind and shows the net", () => {
  const fn = sql.slice(sql.indexOf("create or replace function public.merchant_commission_statement"));
  assert.doesNotMatch(fn, /and p\.kind = 'merchant'/, "service providers get a statement too");
  assert.match(fn, /'rate_bp', v_provider\.commission_bp/);
  assert.match(fn, /'net_egp'/);
});

test("the founder's screen has one field per provider and asks before saving", () => {
  assert.match(operations, /data-form="operations-provider-commission"/);
  assert.match(operations, /renderCommissionManager\(providers, canWrite\)/);
  assert.match(main, /form\.dataset\.form === "operations-provider-commission"/);
  assert.match(main, /askConfirm\(/);
  assert.match(api, /admin_set_provider_commission/);
  assert.match(api, /commission_bp/);
});

test("the provider sees his own statement whatever his kind", () => {
  assert.match(provider, /commissionSection\(options\.statement\)/);
  assert.doesNotMatch(provider, /provider\.kind === "merchant" \? salesSection\(orders\) \+ commissionSection/);
  assert.match(provider, /الصافي بعد العمولة/);
});
