import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

// OR-C279780F sat as 'new' from 4 December. The old sweep alerted once on 5 December and then never
// again for that order, because it only re-alerted orders created after 6 December 16:00. The owner
// learned about it three days later, from the customer asking «عملت اوردر ومش عارف مجاش ليه».
// The sweep now speaks at 10 minutes, at 30 minutes, and every 6 hours after that, and it never
// cancels anything.

const sql = readFileSync(new URL("../supabase/migrations/20261207230000_order_stall_escalation.sql", import.meta.url), "utf8");
const operations = readFileSync(new URL("../src/operations.js", import.meta.url), "utf8");

test("the sweep speaks at ten minutes, then at thirty, then every six hours", () => {
  assert.match(sql, /created_at < now\(\) - interval '10 minutes'/);
  assert.match(sql, /r\.owner_alert_10_at is null/);
  assert.match(sql, /r\.stall_alert_30_at is null and v_mins >= 30/);
  assert.match(sql, /wait_alerted_at < now\(\) - interval '6 hours'/);
});

test("an old order is never left silent again", () => {
  assert.doesNotMatch(sql, /2026-12-06 16:00:00/, "the cutoff that silenced OR-C279780F is gone");
  assert.match(sql, /order by o\.created_at\s+limit 50/);
});

test("the owner hears the merchant and whether his Telegram is linked at all", () => {
  assert.match(sql, /from public\.provider_telegram t/);
  assert.match(sql, /التاجر مش مربوط بتليجرام/);
  assert.match(sql, /'order_waiting'/);
});

test("nothing is cancelled or moved by the sweep", () => {
  const body = sql.slice(sql.indexOf("create or replace function public.order_stall_sweep"), sql.indexOf("revoke all on function"));
  assert.doesNotMatch(body, /update public\.orders\s+set status/i);
  assert.doesNotMatch(body, /status = 'cancelled'/);
  assert.match(body, /القرار ليك/);
});

test("it runs every two minutes, replacing the old job instead of stacking a second one", () => {
  assert.match(sql, /cron\.unschedule\('order-wait-alerts'\)/);
  assert.match(sql, /cron\.schedule\('order-wait-alerts', '\*\/2 \* \* \* \*'/);
});

test("the console shows the stalled orders with the two choices", () => {
  assert.match(operations, /function renderStalledOrders/);
  assert.match(operations, /order\.status === "new"/);
  assert.match(operations, /WAIT_ALERT_MINUTES = 10/);
  assert.match(operations, /id="stalled-orders"/);
  assert.match(operations, /data-status="confirmed"/);
  assert.match(operations, /data-status="cancelled"/);
  assert.match(operations, /renderStalledOrders\(orders, providers, canWrite\)/);
});

// The first real alert read «مستني 4788 دقيقة». A person reads days, not minutes.
const wording = readFileSync(new URL("../supabase/migrations/20261207233000_stall_duration_wording.sql", import.meta.url), "utf8");

test("durations read in minutes, hours or days, in the database and on the screen", async () => {
  const { waitingLabel } = await import("../src/operations.js");
  assert.equal(waitingLabel(1), "1 دقيقة");
  assert.equal(waitingLabel(2), "دقيقتين");
  assert.equal(waitingLabel(9), "9 دقايق");
  assert.equal(waitingLabel(59), "59 دقيقة");
  assert.equal(waitingLabel(60), "1 ساعة");
  assert.equal(waitingLabel(120), "ساعتين");
  assert.equal(waitingLabel(200), "3 ساعات");
  assert.equal(waitingLabel(1440), "1 يوم");
  assert.equal(waitingLabel(4788), "3 أيام");
  assert.match(wording, /create or replace function public\.human_duration\(p_minutes integer\)/);
  assert.match(wording, /when n = 2 then case unit/);
  assert.match(wording, /n between 3 and 10/);
});

test("every stall message uses the shared wording", () => {
  const body = wording.slice(wording.indexOf("create or replace function public.order_stall_sweep"));
  assert.match(body, /public\.human_duration\(v_mins\)/);
  assert.ok((body.match(/public\.human_duration\(v_mins\)/g) || []).length >= 3);
  assert.doesNotMatch(body, /v_mins::text \|\| ' دقيقة'/);
});
