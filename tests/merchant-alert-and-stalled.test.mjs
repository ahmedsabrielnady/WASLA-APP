import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { renderOperationsView } from "../src/operations.js";

const stalled = readFileSync(
  new URL("../supabase/migrations/20261208180000_stalled_orders_exclude_test.sql", import.meta.url),
  "utf8"
);
const link = readFileSync(
  new URL("../supabase/migrations/20261208190000_telegram_self_link.sql", import.meta.url),
  "utf8"
);
const main = readFileSync(new URL("../src/main.js", import.meta.url), "utf8");
const provider = readFileSync(new URL("../src/provider.js", import.meta.url), "utf8");
const webhook = readFileSync(new URL("../supabase/functions/telegram-webhook/index.ts", import.meta.url), "utf8");

test("the test order is cancelled as a test, not deleted", () => {
  assert.match(stalled, /set status = 'cancelled', updated_at = now\(\)/);
  assert.match(stalled, /where ref = 'OR-C279780F'/);
  assert.match(stalled, /and is_test/);
});

test("a test order never reaches the owner's stalled queue", () => {
  assert.doesNotMatch(stalled, /staff_stalled_orders/);
  const html = renderOperationsView({
    profile: { role: "admin", display_name: "أحمد" },
    orders: [
      { id: "t1", ref: "OR-TEST01", status: "new", is_test: true, created_at: new Date(Date.now() - 4 * 1440000).toISOString(), provider_id: "p1", product_name: "طلب تجريبي" },
      { id: "r1", ref: "OR-REAL01", status: "new", is_test: false, created_at: new Date(Date.now() - 4 * 1440000).toISOString(), provider_id: "p1", product_name: "طلب حقيقي" }
    ],
    providers: [{ id: "p1", display_name: "كولكشن" }]
  });
  const queue = html.slice(html.indexOf('id="stalled-orders"'));
  const section = queue.slice(0, queue.indexOf("</section>"));
  assert.match(section, /OR-REAL01/);
  assert.doesNotMatch(section, /OR-TEST01/);
});

test("the link code the bot is given is the shape the bot reads", () => {
  // The webhook only accepts /start CODE where CODE is exactly 8 characters.
  assert.match(webhook, /\(\?:\\\/start\\s\+\)\?\(\[A-Za-z0-9\]\{8\}\)/);
  assert.match(link, /substr\(pg_catalog\.replace\(gen_random_uuid\(\)::text, '-', ''\), 1, 8\)/);
  assert.match(link, /interval '15 minutes'/);
});

test("a merchant can see the link state and undo it", () => {
  assert.match(provider, /متصل ✓/);
  assert.match(provider, /data-action="unlink-telegram"/);
  assert.match(provider, /data-action="link-telegram-open"[^>]*>اربط تليجرام</);
  assert.match(link, /delete from public\.provider_telegram where user_id = \(select auth\.uid\(\)\)/);
  assert.match(main, /data-action="link-telegram-open"/);
});

test("an order screen with no channel says so and offers the link there", () => {
  assert.match(main, /الطلب ده مش هيوصلك عليه تنبيه/);
  assert.match(main, /اربط تيليجرام الآن/);
  assert.doesNotMatch(main, /mo-tg-hint/);
});
