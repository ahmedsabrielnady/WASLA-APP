import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { renderProviderView } from "../src/provider.js";

const migration = readFileSync(
  new URL("../supabase/migrations/20261231220000_provider_missed_orders.sql", import.meta.url),
  "utf8"
);
const supabaseSource = readFileSync(new URL("../src/supabase.js", import.meta.url), "utf8");

const provider = { id: "p1", kind: "technician", display_name: "فني", approved: true, active: true, is_test: false };

test("a missed order is only his own, only timeouts, only the last 12 hours", () => {
  assert.match(migration, /p\.user_id = auth\.uid\(\)/);
  assert.match(migration, /a\.outcome = 'timeout'/);
  assert.match(migration, /a\.closed_at > pg_catalog\.now\(\) - interval '12 hours'/);
  assert.match(migration, /limit 3/);
});

test("the workspace reads the missed rows next to the orders", () => {
  assert.match(supabaseSource, /rpc\/provider_missed_orders/);
  assert.match(supabaseSource, /missed: Array\.isArray\(missed\) \? missed : \[\]/);
});

test("the provider screen says the order was missed instead of letting it vanish", () => {
  const html = renderProviderView({
    profile: { role: "technician", display_name: "فني" },
    provider,
    orders: [],
    missed: [{ ref: "OR-MISS01", sector: "nursing", closed_at: new Date().toISOString() }]
  });
  assert.match(html, /id="missed-note"/);
  assert.match(html, /فاتك طلب/);
  assert.match(html, /كان عندك ٥ دقايق/);
  assert.match(html, /OR-MISS01/);
});

test("nothing is said when nothing was missed", () => {
  const html = renderProviderView({ profile: { role: "technician" }, provider, orders: [], missed: [] });
  assert.doesNotMatch(html, /missed-note/);
  assert.doesNotMatch(html, /فاتك طلب/);
});
